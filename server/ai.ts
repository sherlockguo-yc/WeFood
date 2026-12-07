import type { FoodDB } from './database.js';
import { fail, HttpError } from './errors.js';
import { extractionSchema, type Extraction } from '../shared/voiceDraft.js';

export type AiConfig = {
  key?: string; baseUrl?: string; asrModel?: string; llmModel?: string;
  dailyLimit?: number; userDailyLimit?: number;
};
type Bucket = 'asr' | 'llm';
type Options = AiConfig & { db: FoodDB; fetchImpl?: typeof fetch; now?: () => Date; timeoutMs?: number };
export type ExtractionContext = { people: string[]; tags: string[]; restaurants: string[]; dishes: string[] };

/** 旧的通用域名仍可正常使用；需要更高稳定性时用 WEFOOD_AI_BASE_URL 指向业务空间专属域名。 */
export const DEFAULT_AI_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
/** 模型名以百炼控制台实际可用的为准；输出由 Zod 严格校验，模型不支持严格 schema 时自动降级。 */
export const DEFAULT_ASR_MODEL = 'qwen3-asr-flash';
export const DEFAULT_LLM_MODEL = 'qwen3.8-flash';
/** 上游要求 Base64 编码后不超过 10MB：4*ceil(n/3) ≤ 10,000,000。 */
const MAX_AUDIO_BYTES = 7_500_000;
const MAX_TEXT = 4000;

/**
 * 抽取结果的 JSON Schema。手写而不是从 Zod 生成，是为了完全掌控关键字：
 * 上游会拒绝 multipleOf / uniqueItems / contains / minContains / maxContains /
 * additionalItems / patternProperties / propertyNames，这里一个都不用。
 * 所有字段都列进 required，避免严格模式下可选字段被模型漏掉。
 */
export const EXTRACTION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    restaurant: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '店铺名称；识别不出时填空字符串' },
        addressText: { type: 'string', description: '用户口述的地址或位置描述原话；没有填空字符串' },
        budget: { type: ['integer', 'null'], description: '人均消费金额（元）；只有明确提到人均时填写，否则 null' },
        tags: { type: 'array', items: { type: 'string' }, description: '只能从候选标签中选择' },
        note: { type: 'string', description: '环境、排队、服务等其它描述；没有填空字符串' },
        wantToVisit: { type: 'boolean', description: '用户表示还没去过、以后想去时为 true' },
        brandName: { type: 'string', description: '连锁品牌名；只有明确提到连锁品牌时填写，否则填空字符串' }
      },
      required: ['name', 'addressText', 'budget', 'tags', 'note', 'wantToVisit', 'brandName'],
      additionalProperties: false
    },
    dishes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '菜名' },
          variant: { type: 'string', description: '规格或份量，如小份、微辣；没有填空字符串' },
          tags: { type: 'array', items: { type: 'string' }, description: '只能从候选标签中选择' },
          note: { type: 'string', description: '这道菜的其它描述，含提到的价格；没有填空字符串' }
        },
        required: ['name', 'variant', 'tags', 'note'],
        additionalProperties: false
      }
    },
    opinions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          personName: { type: 'string', description: '评价人，保留用户原话，如「我」「老婆」' },
          dishName: { type: ['string', 'null'], description: '评价的菜名，必须是 dishes 里出现过的菜名；对店铺整体的评价填 null' },
          feeling: { type: ['string', 'null'], enum: ['like', 'good', 'neutral', 'dislike', null], description: 'like 喜欢、good 还行、neutral 一般、dislike 不合口味；没提到感受填 null' },
          again: { type: ['boolean', 'null'], description: '还想再吃为 true，不想再点为 false，不确定填 null' },
          note: { type: 'string', description: '评价的具体感受；没有填空字符串' }
        },
        required: ['personName', 'dishName', 'feeling', 'again', 'note'],
        additionalProperties: false
      }
    },
    warnings: { type: 'array', items: { type: 'string' }, description: '需要用户留意的问题，例如识别到多家店' }
  },
  required: ['restaurant', 'dishes', 'opinions', 'warnings'],
  additionalProperties: false
} as const;

export const systemPrompt = (c: ExtractionContext) => `你是 WeFood 的录入助手。用户会用一段话描述一次用餐经历，你要从中抽取店铺、菜品和评价，只输出 JSON，不要输出任何解释。

规则：
1. 只使用原文里出现的信息。绝对不要编造原文没有的价格、菜名、地址或人名；无法确定的字段填空字符串、null 或空数组。
2. 一次只处理一家店。如果提到多家店，只取第一家，其余在 warnings 里说明。
3. 菜名必须出现在 dishes 里；评价里的 dishName 只能是 dishes 中已有的菜名，否则填 null（表示对店铺整体的评价）。
4. personName 保留用户原话（如「我」「老婆」「老王」），不要改写。
5. feeling 只能取 like（喜欢）、good（还行）、neutral（一般）、dislike（不合口味）或 null；again 表示还想再吃，不确定填 null。
6. tags 只能从候选标签里选，不要创造新标签；其它描述写进 note。
7. 原文出现「人均 X」（即使带「左右」「大概」）就把 X 填进 budget，不要写进 note；单道菜的价格写进该菜品的 note，格式如「68元」；原文没提价格就不要写任何价格。
8. wantToVisit 只在用户表示还没去过（如「还没去过」「先记下来」「下次去试试」）时为 true；已经吃过、只是说「下次还想去」时为 false，这个意愿放进 again。
9. 用户对每道菜和店铺的每一条感受都要各占一条 opinions，不要合并，也不要漏掉。

候选人物：${c.people.join('、') || '（无）'}
候选标签：${c.tags.join('、') || '（无）'}
已有店铺：${c.restaurants.join('、') || '（无）'}
已有菜品：${c.dishes.join('、') || '（无）'}`;

type Upstream = { status: number; text: string; json: Record<string, unknown> | null };

const readContent = (json: Record<string, unknown> | null) => {
  const choices = json?.choices;
  if (!Array.isArray(choices) || !choices.length) return '';
  const message = (choices[0] as { message?: { content?: unknown } })?.message;
  return typeof message?.content === 'string' ? message.content : '';
};

/** 模型偶尔会把 JSON 包在代码围栏里，先剥掉再解析。 */
const parseJsonObject = (content: string): unknown => {
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  if (!trimmed) return undefined;
  try {
    const value = JSON.parse(trimmed) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch { return undefined; }
};

export function createAi(options: Options) {
  const { db } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const baseUrl = (options.baseUrl?.trim() || DEFAULT_AI_BASE_URL).replace(/\/+$/, '');
  const asrModel = options.asrModel?.trim() || DEFAULT_ASR_MODEL;
  const llmModel = options.llmModel?.trim() || DEFAULT_LLM_MODEL;
  const limits: Record<Bucket, { daily: number; perUser: number }> = {
    asr: { daily: options.dailyLimit ?? 100, perUser: options.userDailyLimit ?? 30 },
    llm: { daily: options.dailyLimit ?? 100, perUser: options.userDailyLimit ?? 30 }
  };
  db.exec('CREATE TABLE IF NOT EXISTS ai_quota (day TEXT NOT NULL, owner_id TEXT NOT NULL, bucket TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day,owner_id,bucket))');
  const consume = (owner: string, bucket: Bucket) => db.transaction(() => {
    const stamp = now().getTime(), day = new Date(stamp + 8 * 3600_000).toISOString().slice(0, 10);
    const total = (db.prepare('SELECT COALESCE(SUM(count),0) n FROM ai_quota WHERE day=? AND bucket=?').get(day, bucket) as { n: number }).n;
    const count = (db.prepare('SELECT count FROM ai_quota WHERE day=? AND owner_id=? AND bucket=?').get(day, owner, bucket) as { count: number } | undefined)?.count ?? 0;
    if (total >= limits[bucket].daily || count >= limits[bucket].perUser) fail(429, 'AI_QUOTA', '今天的 AI 额度已用完，可以先手动添加店铺');
    db.prepare('INSERT INTO ai_quota VALUES (?,?,?,1) ON CONFLICT(day,owner_id,bucket) DO UPDATE SET count=count+1').run(day, owner, bucket);
    db.prepare('DELETE FROM ai_quota WHERE day<?').run(new Date(stamp - 30 * 86400_000).toISOString().slice(0, 10));
  })();

  async function post(body: unknown): Promise<Upstream> {
    if (!options.key?.trim()) fail(503, 'AI_CONFIG', '尚未配置 AI 服务密钥，可以先手动添加店铺');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
    try {
      const res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await res.text();
      let json: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
      } catch { /* 非 JSON 响应交给状态码分支处理 */ }
      return { status: res.status, text: text.slice(0, 300), json };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (controller.signal.aborted) fail(504, 'AI_TIMEOUT', 'AI 服务响应超时，请稍后重试');
      fail(502, 'AI_UPSTREAM', 'AI 服务连接失败，请稍后重试');
    } finally { clearTimeout(timer); }
  }

  const upstreamFail = (status: number, what: string): never =>
    fail(status === 429 ? 429 : 502, status === 429 ? 'AI_QUOTA' : 'AI_UPSTREAM', status === 429 ? 'AI 服务繁忙或额度用尽，请稍后再试' : `${what}失败，请稍后重试`);

  return {
    configured: !!options.key?.trim(),
    asrModel,
    llmModel,

    /** 录音转文字。Base64 Data URI 同步返回，不需要公网 URL 或 OSS；录音只在内存里流转。 */
    async transcribe(input: { buffer: Buffer; mime: string; owner: string }): Promise<string> {
      if (!input.buffer.length) fail(400, 'NO_AUDIO', '没有收到录音，请重新录制');
      if (input.buffer.length > MAX_AUDIO_BYTES) fail(413, 'AUDIO_TOO_LARGE', '录音太长，请控制在 90 秒以内再试');
      const mime = /^audio\/[a-z0-9.+-]+/i.exec(input.mime)?.[0] ?? 'audio/webm';
      consume(input.owner, 'asr');
      const data = `data:${mime};base64,${input.buffer.toString('base64')}`;
      const user = { role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] };
      /**
       * 实测（2026-12-07，qwen3-asr-flash）：不接受 system 词表消息（400），所以不带词表；
       * asr_options.enable_itn 可用，会把「一百二」转成「120」，对人均预算抽取很关键。
       * 万一某个模型不接受 asr_options，再退回最小请求。
       */
      let res = await post({ model: asrModel, messages: [user], stream: false, asr_options: { language: 'zh', enable_itn: true } });
      if (res.status === 400 || res.status === 422) res = await post({ model: asrModel, messages: [user], stream: false });
      if (res.status !== 200) upstreamFail(res.status, '语音识别');
      const content = readContent(res.json);
      if (!content.trim()) fail(502, 'AI_EMPTY', '没有识别出内容，可以再说一遍或改用文字输入');
      return content.trim().slice(0, MAX_TEXT);
    },

    /** 文本 → 结构化抽取结果。严格 schema 不被模型支持时会降级为 json_object，最终由 Zod 兜底。 */
    async extract(input: { text: string; owner: string; context: ExtractionContext }): Promise<Extraction> {
      const text = input.text.trim();
      if (!text) fail(400, 'VALIDATION', '请先说一段话或输入文字');
      if (text.length > MAX_TEXT) fail(400, 'VALIDATION', `这段话太长了，请精简到 ${MAX_TEXT} 字以内`);
      consume(input.owner, 'llm');
      const messages: { role: string; content: string }[] = [
        { role: 'system', content: systemPrompt(input.context) },
        { role: 'user', content: `用户描述：\n${text}` }
      ];
      const formats = [
        { type: 'json_schema', json_schema: { name: 'wefood_draft', strict: true, schema: EXTRACTION_JSON_SCHEMA } },
        { type: 'json_object' }
      ];
      for (let attempt = 0; attempt < formats.length; attempt++) {
        /** 开启结构化输出时不能设 max_tokens，否则 JSON 会被截断；关闭思考模式避免十几秒的额外延迟。 */
        const res = await post({ model: llmModel, messages, response_format: formats[attempt], enable_thinking: false });
        if (res.status === 400 && attempt === 0) continue;
        if (res.status !== 200) upstreamFail(res.status, '整理草稿');
        const content = readContent(res.json);
        const parsed = parseJsonObject(content);
        const checked = parsed === undefined ? null : extractionSchema.safeParse(parsed);
        if (checked?.success) return checked.data;
        const issue = checked ? checked.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('；') : '输出不是 JSON 对象';
        messages.push({ role: 'assistant', content: content.slice(0, 2000) }, { role: 'user', content: `上一次输出不符合要求（${issue}）。请严格按照 JSON 结构重新输出，不要添加任何解释。` });
      }
      fail(502, 'AI_SCHEMA', 'AI 返回的内容无法解析，请换个说法再试，或手动添加店铺');
    }
  };
}
export type AiService = ReturnType<typeof createAi>;
