import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';
import type { AiConfig } from '../server/ai.js';
import type { MapsConfig } from '../server/maps.js';

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach(fn => fn()));

function fixture(ai: AiConfig = { key: 'test-ai-key' }, aiFetch?: typeof fetch, maps: MapsConfig = {}, mapsFetch?: typeof fetch) {
  const dir = mkdtempSync(join(tmpdir(), 'wefood-voice-'));
  const db = openDatabase(dir);
  cleanup.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { db, dir, app: createApp({ db, dataDir: dir, setupToken: 'voice-setup-token', origins: ['http://localhost'], secureCookie: false, ai, aiFetch, maps, mapsFetch }) };
}

async function login(f: ReturnType<typeof fixture>) {
  const agent = request.agent(f.app);
  const h = await agent.get('/api/auth/status');
  const r = await agent.post('/api/auth/setup').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf })
    .send({ username: 'voiceuser', password: 'voice-password-123', setupToken: 'voice-setup-token' });
  return { agent, headers: { Origin: 'http://localhost', 'X-CSRF-Token': r.body.data.csrf } };
}

/** 按请求体区分语音识别和文本抽取，逐次返回预设响应。 */
function fakeAi(replies: ((body: Record<string, any>) => Response)[]) {
  const calls: Record<string, any>[] = [];
  const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, any>;
    calls.push(body);
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    return reply(body);
  });
  return { fetchImpl, calls };
}

const completion = (content: string, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
const isAsr = (body: Record<string, any>) => Array.isArray(body.messages?.at(-1)?.content);

const sample = {
  restaurant: { name: '海底捞', addressText: '海岸城三楼', budget: 120, tags: ['辣', '不存在的标签'], note: '排队半小时', wantToVisit: false, brandName: '' },
  dishes: [
    { name: '毛肚', variant: '', tags: ['辣'], note: '68元' },
    { name: '虾滑', variant: '小份', tags: [], note: '' }
  ],
  opinions: [
    { personName: '我', dishName: '毛肚', feeling: 'like', again: true, note: '很脆' },
    { personName: '我', dishName: '虾滑', feeling: 'neutral', again: null, note: '' },
    { personName: '老婆', dishName: null, feeling: 'dislike', again: false, note: '太辣了' },
    { personName: '老王', dishName: '毛肚', feeling: 'good', again: null, note: '' },
    { personName: '我', dishName: '不存在的菜', feeling: 'good', again: null, note: '' }
  ],
  warnings: []
};

const blankRestaurant = { name: '草稿店', brandId: '', brandName: '', address: '', location: null, note: '', tags: [], budget: null, wantToVisit: false, archived: false, photos: [], menuUrl: '', menuProgram: '', menuQr: null };

describe('语音与文字草稿', () => {
  it('未配置密钥时明确提示，接口不静默失败', async () => {
    const f = fixture({}); const { agent, headers } = await login(f);
    const asr = await agent.post('/api/voice/transcribe').set(headers).attach('audio', Buffer.from('fake'), { filename: 'voice.webm', contentType: 'audio/webm' });
    expect(asr.status).toBe(503);
    expect(asr.body.error.code).toBe('AI_CONFIG');
    const draft = await agent.post('/api/voice/drafts').set(headers).send({ text: '今天吃了面' });
    expect(draft.status).toBe(503);
    expect(draft.body.error.code).toBe('AI_CONFIG');
    /** 文字入口以外的正常录入不受影响。 */
    expect((await agent.post('/api/restaurants').set(headers).send({ name: '手动店' })).status).toBe(201);
  });

  it('录音转文字用 Base64 Data URI + asr_options；上游拒绝 asr_options 时退回最小请求', async () => {
    const ai = fakeAi([body => (isAsr(body) && body.asr_options ? new Response('{"error":"bad request"}', { status: 400 }) : completion('今天在海岸城吃了海底捞'))]);
    const f = fixture({ key: 'k' }, ai.fetchImpl); const { agent, headers } = await login(f);
    const r = await agent.post('/api/voice/transcribe').set(headers).attach('audio', Buffer.from('fake-audio'), { filename: 'voice.webm', contentType: 'audio/webm;codecs=opus' });
    expect(r.status).toBe(200);
    expect(r.body.data.text).toBe('今天在海岸城吃了海底捞');
    expect(ai.calls).toHaveLength(2);
    const first = ai.calls[0];
    expect(first.model).toBe('qwen3-asr-flash');
    /** 实测 qwen3-asr-flash 不接受 system 词表消息（400），所以只发一条音频消息。 */
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0].content[0].input_audio.data.startsWith('data:audio/webm;base64,')).toBe(true);
    expect(first.asr_options).toMatchObject({ language: 'zh', enable_itn: true });
    /** 第二次退回最小请求：没有 asr_options。 */
    expect(ai.calls[1].messages).toHaveLength(1);
    expect(ai.calls[1].asr_options).toBeUndefined();
  });

  it('抽取结果落成草稿：人物匹配、标签过滤、菜品下标映射、未知项进 warnings', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const mapsFetch = vi.fn(async () => new Response(JSON.stringify({ status: 0, count: 2, data: [
      { id: 'poi-other', title: '海岸城美食广场', address: '海岸城 3 楼', location: { lat: 22.5, lng: 113.9 }, category: '餐饮' },
      { id: 'poi-hit', title: '海底捞(海岸城店)', address: '海岸城 3 楼 301', location: { lat: 22.51, lng: 113.91 }, category: '餐饮' }
    ] })));
    const f = fixture({ key: 'k' }, ai.fetchImpl, { key: 'maps-key' }, mapsFetch as unknown as typeof fetch);
    const { agent, headers } = await login(f);
    await agent.post('/api/people').set(headers).send({ name: '老婆' });
    const r = await agent.post('/api/voice/drafts').set(headers).send({ text: '今天在海岸城三楼吃了海底捞…' });
    expect(r.status).toBe(201);
    /** 结构化输出不能设 max_tokens（会被截断），并关闭思考模式避免十几秒延迟。 */
    expect(ai.calls[0].max_tokens).toBeUndefined();
    expect(ai.calls[0].enable_thinking).toBe(false);
    expect(ai.calls[0].response_format.type).toBe('json_schema');
    const draft = r.body.data;
    /** 不在标签体系里的标签被丢掉，菜价留在备注里。 */
    expect(draft.restaurant).toMatchObject({ name: '海底捞', address: '海岸城三楼', budget: 120, tags: ['辣'], note: '排队半小时' });
    expect(draft.dishes).toHaveLength(2);
    expect(draft.dishes[0]).toMatchObject({ name: '毛肚', tags: ['辣'], note: '68元' });
    const people = (await agent.get('/api/people')).body.data as { id: string; name: string }[];
    const wife = people.find(p => p.name === '老婆')!;
    const me = people.find(p => p.name === '我')!;
    /** 认得出的人填上 id，认不出的留空并进 warnings；对不上菜品的评价降级为店铺整体。 */
    expect(draft.opinions.map((o: any) => [o.personName, o.personId, o.dishIndex])).toEqual([
      ['我', me.id, 0], ['我', me.id, 1], ['老婆', wife.id, null], ['老王', '', 0], ['我', me.id, null]
    ]);
    const warnings = draft.warnings.join('|');
    expect(warnings).toContain('老王');
    expect(warnings).toContain('不存在的菜');
    /** 店名命中的候选排在前面。 */
    expect(draft.placeCandidates.map((c: any) => c.name)).toEqual(['海底捞(海岸城店)', '海岸城美食广场']);
    expect((await agent.get('/api/voice/drafts')).body.data).toHaveLength(1);
  });

  it('模型不接受严格 schema 时降级 json_object；输出不合结构时重试一次后报错且不留草稿', async () => {
    const downgrade = fakeAi([body => (body.response_format?.type === 'json_schema' ? new Response('{"error":"unsupported"}', { status: 400 }) : completion(JSON.stringify(sample)))]);
    const f1 = fixture({ key: 'k' }, downgrade.fetchImpl); const a = await login(f1);
    const ok = await a.agent.post('/api/voice/drafts').set(a.headers).send({ text: '随便说一段' });
    expect(ok.status).toBe(201);
    expect(downgrade.calls.map(c => c.response_format.type)).toEqual(['json_schema', 'json_object']);

    const broken = fakeAi([() => completion('{"restaurant":')]);
    const f2 = fixture({ key: 'k' }, broken.fetchImpl); const b = await login(f2);
    const bad = await b.agent.post('/api/voice/drafts').set(b.headers).send({ text: '随便说一段' });
    expect(bad.status).toBe(502);
    expect(bad.body.error.code).toBe('AI_SCHEMA');
    expect(broken.calls).toHaveLength(2);
    expect((await b.agent.get('/api/voice/drafts')).body.data).toHaveLength(0);
  });

  it('地图候选失败不影响草稿生成，只给出提示', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const f = fixture({ key: 'k' }, ai.fetchImpl); const { agent, headers } = await login(f);
    const r = await agent.post('/api/voice/drafts').set(headers).send({ text: '随便说一段' });
    expect(r.status).toBe(201);
    expect(r.body.data.placeCandidates).toEqual([]);
    expect(r.body.data.warnings.join('|')).toContain('地图候选');
  });

  it('提交用一次事务写入店铺、菜品和评价，草稿标记已提交', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const f = fixture({ key: 'k' }, ai.fetchImpl); const { agent, headers } = await login(f);
    await agent.post('/api/people').set(headers).send({ name: '老婆' });
    const draft = (await agent.post('/api/voice/drafts').set(headers).send({ text: '随便说一段' })).body.data;
    const people = (await agent.get('/api/people')).body.data as { id: string; name: string }[];
    const wife = people.find(p => p.name === '老婆')!;
    const opinions = draft.opinions.map((o: any) => ({ ...o, personId: o.personId || wife.id }));
    const r = await agent.post(`/api/voice/drafts/${draft.id}/commit`).set(headers).send({ restaurant: draft.restaurant, dishes: draft.dishes, opinions });
    expect(r.status).toBe(200);
    const overview = (await agent.get(`/api/restaurants/${r.body.data.restaurantId}/overview`)).body.data;
    expect(overview.restaurant).toMatchObject({ name: '海底捞', budget: 120, address: '海岸城三楼' });
    expect(overview.dishes.map((d: any) => d.name).sort()).toEqual(['毛肚', '虾滑']);
    expect(overview.opinions).toHaveLength(opinions.length);
    expect((await agent.get('/api/voice/drafts')).body.data).toHaveLength(0);
    /** 重复提交不会建第二家店。 */
    const again = await agent.post(`/api/voice/drafts/${draft.id}/commit`).set(headers).send({ restaurant: draft.restaurant, dishes: draft.dishes, opinions });
    expect(again.status).toBe(409);
    expect((await agent.get('/api/restaurants')).body.data).toHaveLength(1);
  });

  it('地图 POI 已在记忆库时拒绝提交并整体回滚，不把菜品挂到已有店铺', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const f = fixture({ key: 'k' }, ai.fetchImpl); const { agent, headers } = await login(f);
    const existing = (await agent.post('/api/restaurants').set(headers).send({
      name: '海底捞(海岸城店)', location: { lat: 22.51, lng: 113.91, crs: 'GCJ-02', source: 'tencent', providerId: 'poi-hit' }
    })).body.data;
    const draft = (await agent.post('/api/voice/drafts').set(headers).send({ text: '随便说一段' })).body.data;
    const r = await agent.post(`/api/voice/drafts/${draft.id}/commit`).set(headers).send({
      restaurant: { ...blankRestaurant, name: '海底捞', location: { lat: 22.51, lng: 113.91, crs: 'GCJ-02', source: 'tencent', providerId: 'poi-hit' } },
      dishes: [{ name: '毛肚', variant: '', tags: [], note: '' }], opinions: []
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('POI_EXISTS');
    expect(r.body.error.detail).toMatchObject({ id: existing.id, name: '海底捞(海岸城店)' });
    expect((await agent.get('/api/restaurants')).body.data).toHaveLength(1);
    expect((await agent.get('/api/dishes')).body.data).toHaveLength(0);
    /** 草稿仍然可改，改掉位置后可以正常提交。 */
    const retry = await agent.post(`/api/voice/drafts/${draft.id}/commit`).set(headers).send({
      restaurant: { ...blankRestaurant, name: '海底捞' }, dishes: [{ name: '毛肚', variant: '', tags: [], note: '' }], opinions: []
    });
    expect(retry.status).toBe(200);
    expect((await agent.get('/api/restaurants')).body.data).toHaveLength(2);
  });

  it('同品牌同名菜品已有评价时先拒绝，再按跳过或覆盖提交', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const f = fixture({ key: 'k' }, ai.fetchImpl); const { agent, headers } = await login(f);
    const shop = (await agent.post('/api/restaurants').set(headers).send({ name: '品牌店A', brandName: '测试品牌' })).body.data;
    const dish = (await agent.post('/api/dishes').set(headers).send({ name: '毛肚', restaurantId: shop.id })).body.data;
    const me = ((await agent.get('/api/people')).body.data as { id: string; name: string }[]).find(p => p.name === '我')!;
    await agent.post('/api/opinions').set(headers).send({ restaurantId: shop.id, personId: me.id, dishId: dish.id, feeling: 'good', again: null, note: '之前觉得还行' });

    const makeDraft = async () => (await agent.post('/api/voice/drafts').set(headers).send({ text: '随便说一段' })).body.data;
    const payload = (policy?: string) => ({
      restaurant: { ...blankRestaurant, name: '品牌店B', brandName: '测试品牌' },
      dishes: [{ name: '毛肚', variant: '', tags: [], note: '' }],
      opinions: [{ personId: me.id, personName: '我', dishIndex: 0, feeling: 'like', again: true, note: '这次很好' }],
      ...(policy ? { opinionPolicy: policy } : {})
    });

    const first = makeDraft();
    const blocked = await agent.post(`/api/voice/drafts/${(await first).id}/commit`).set(headers).send(payload());
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('OPINION_EXISTS');
    expect(blocked.body.error.detail[0]).toMatchObject({ personName: '我', dishName: '毛肚', note: '之前觉得还行' });
    /** 整体回滚：没有留下半家店。 */
    expect((await agent.get('/api/restaurants')).body.data).toHaveLength(1);

    const skipped = await agent.post(`/api/voice/drafts/${(await first).id}/commit`).set(headers).send(payload('skip'));
    expect(skipped.status).toBe(200);
    expect(skipped.body.data).toMatchObject({ opinions: 0 });
    expect(skipped.body.data.skipped).toEqual([{ personName: '我', dishName: '毛肚' }]);
    const kept = (await agent.get(`/api/dishes/${dish.id}`)).body.data;
    expect(kept.name).toBe('毛肚');
    const keptOpinion = (await agent.get(`/api/opinions?restaurantId=${shop.id}`)).body.data as any[];
    expect(keptOpinion.find(o => o.dishId === dish.id).note).toBe('之前觉得还行');

    const second = await makeDraft();
    const overwritten = await agent.post(`/api/voice/drafts/${second.id}/commit`).set(headers).send(payload('overwrite'));
    expect(overwritten.status).toBe(200);
    expect(overwritten.body.data).toMatchObject({ opinions: 1 });
    const after = (await agent.get(`/api/opinions?restaurantId=${shop.id}`)).body.data as any[];
    expect(after.find(o => o.dishId === dish.id)).toMatchObject({ feeling: 'like', again: true, note: '这次很好' });
  });

  it('草稿只能本人读写，可修改可丢弃', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const f = fixture({ key: 'k' }, ai.fetchImpl); const { agent, headers } = await login(f);
    const draft = (await agent.post('/api/voice/drafts').set(headers).send({ text: '随便说一段' })).body.data;
    const updated = { ...draft, restaurant: { ...draft.restaurant, name: '改过的店名' }, dishes: [], opinions: [], warnings: [] };
    const put = await agent.put(`/api/voice/drafts/${draft.id}`).set(headers).send(updated);
    expect(put.status).toBe(200);
    expect(put.body.data.restaurant.name).toBe('改过的店名');
    expect((await agent.get(`/api/voice/drafts/${draft.id}`)).body.data.restaurant.name).toBe('改过的店名');

    const invite = (await agent.post('/api/auth/invites').set(headers)).body.data.token;
    const other = request.agent(f.app); const h = await other.get('/api/auth/status');
    const auth = await other.post('/api/auth/register').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'friend', password: 'voice-password-123', invite });
    const otherHeaders = { Origin: 'http://localhost', 'X-CSRF-Token': auth.body.data.csrf };
    expect((await other.get(`/api/voice/drafts/${draft.id}`)).status).toBe(404);
    expect((await other.put(`/api/voice/drafts/${draft.id}`).set(otherHeaders).send(updated)).status).toBe(404);
    expect((await other.delete(`/api/voice/drafts/${draft.id}`).set(otherHeaders)).status).toBe(404);
    expect((await other.get('/api/voice/drafts')).body.data).toHaveLength(0);

    expect((await agent.delete(`/api/voice/drafts/${draft.id}`).set(headers)).status).toBe(200);
    expect((await agent.get(`/api/voice/drafts/${draft.id}`)).status).toBe(404);
  });

  it('AI 配额用尽返回 429，不会继续调用上游', async () => {
    const ai = fakeAi([() => completion(JSON.stringify(sample))]);
    const f = fixture({ key: 'k', dailyLimit: 1, userDailyLimit: 1 }, ai.fetchImpl); const { agent, headers } = await login(f);
    expect((await agent.post('/api/voice/drafts').set(headers).send({ text: '第一段' })).status).toBe(201);
    const second = await agent.post('/api/voice/drafts').set(headers).send({ text: '第二段' });
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe('AI_QUOTA');
    expect(ai.calls).toHaveLength(1);
  });
});
