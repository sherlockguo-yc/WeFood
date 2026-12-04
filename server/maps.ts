import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { FoodDB } from './database.js';
import { coordinatesSchema, type FoodLocation, type Place } from '../shared/geo.js';
import { fail, HttpError } from './errors.js';

export type MapsConfig = {
  jsKey?: string; key?: string; sk?: string;
  dailyLimit?: number; userDailyLimit?: number;
  suggestDailyLimit?: number; suggestUserDailyLimit?: number;
};
type Bucket = 'search' | 'suggest';
type Options = MapsConfig & { db: FoodDB; fetchImpl?: typeof fetch; now?: () => Date; timeoutMs?: number; cacheMs?: number };
export type { Place } from '../shared/geo.js';

/** 腾讯地点搜索与输入提示的每页上限都是 20，超过会返回 status=348 参数错误。 */
const PAGE_SIZE = 20;
const SUGGEST_PAGE_SIZE = 10;
/** 腾讯最多返回 200 条数据，count 可能更大。 */
const MAX_RESULTS = 200;
const MAX_CONCURRENT = 4;
const DEFAULT_CACHE_MS = 60_000;

const rowSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(120),
  address: z.string().max(300).default(''),
  category: z.string().max(200).default(''),
  location: coordinatesSchema,
  _distance: z.number().nonnegative().optional(),
  city: z.string().max(60).optional(),
  district: z.string().max(60).optional(),
  ad_info: z.object({ city: z.string().max(60).optional(), district: z.string().max(60).optional() }).optional()
});
const searchSchema = z.object({
  keyword: z.string().trim().min(1).max(96),
  region: z.string().trim().min(1).max(80).regex(/^[^(),\u0000-\u001f]+$/).optional(),
  center: coordinatesSchema.extend({ crs: z.literal('GCJ-02') }).strict().optional(),
  radiusMeters: z.number().int().min(10).max(1000).optional(),
  autoExtend: z.boolean().optional(),
  viewport: z.object({ sw: coordinatesSchema, ne: coordinatesSchema }).strict().optional(),
  page: z.number().int().min(1).max(20).default(1)
}).strict().refine(p => [p.region, p.center, p.viewport].filter(v => v !== undefined).length === 1, '请选择一种搜索范围：地图中心附近、当前视野或城市/区域');
const suggestSchema = z.object({
  keyword: z.string().trim().min(1).max(96),
  center: coordinatesSchema.extend({ crs: z.literal('GCJ-02') }).strict().optional(),
  region: z.string().trim().min(1).max(80).regex(/^[^(),\u0000-\u001f]+$/).optional(),
  page: z.number().int().min(1).max(10).default(1)
}).strict();

/** 中心点附近默认 1 公里起、auto_extend=1 自动扩到 2/5 公里直至全城并按距离排序；矩形视野按当前可视范围检索。 */
function scopeOf(p: z.infer<typeof searchSchema>): Record<string, string> {
  if (p.viewport) return { boundary: `rectangle(${p.viewport.sw.lat},${p.viewport.sw.lng},${p.viewport.ne.lat},${p.viewport.ne.lng})` };
  if (p.center) return { boundary: `nearby(${p.center.lat},${p.center.lng},${p.radiusMeters ?? 1000},${p.autoExtend === false ? 0 : 1})`, orderby: '_distance' };
  return { boundary: `region(${p.region},0)` };
}

const normalize = (raw: unknown): Place => {
  const r = rowSchema.safeParse(raw);
  if (!r.success) fail(502, 'MAPS_RESPONSE', '地图返回的地点资料不完整，请换个关键词');
  const d = r.data, city = d.ad_info?.city ?? d.city, district = d.ad_info?.district ?? d.district;
  return {
    name: d.title, address: d.address, category: d.category,
    location: { ...d.location, crs: 'GCJ-02', source: 'tencent', providerId: d.id },
    ...(d._distance !== undefined ? { distance: Math.round(d._distance) } : {}),
    ...(city ? { city } : {}),
    ...(district ? { district } : {})
  };
};

export function createMaps(options: Options) {
  const { db } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const cacheMs = options.cacheMs ?? DEFAULT_CACHE_MS;
  const limits: Record<Bucket, { daily: number; perUser: number }> = {
    search: { daily: options.dailyLimit ?? 100, perUser: options.userDailyLimit ?? 60 },
    suggest: { daily: options.suggestDailyLimit ?? 1000, perUser: options.suggestUserDailyLimit ?? 300 }
  };
  db.exec('CREATE TABLE IF NOT EXISTS map_quota (day TEXT NOT NULL, owner_id TEXT NOT NULL, bucket TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day,owner_id,bucket))');
  let active = 0;
  const cache = new Map<string, { at: number; data: Record<string, unknown> }>();
  const sorted = (params: Record<string, string>) => Object.entries(params).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const consume = (owner: string, bucket: Bucket) => db.transaction(() => {
    const stamp = now().getTime(), day = new Date(stamp + 8 * 3600_000).toISOString().slice(0, 10);
    const total = (db.prepare('SELECT COALESCE(SUM(count),0) n FROM map_quota WHERE day=? AND bucket=?').get(day, bucket) as { n: number }).n;
    const count = (db.prepare('SELECT count FROM map_quota WHERE day=? AND owner_id=? AND bucket=?').get(day, owner, bucket) as { count: number } | undefined)?.count ?? 0;
    if (total >= limits[bucket].daily || count >= limits[bucket].perUser) fail(429, 'MAPS_QUOTA', '已达到本服务今日地图查询预算，请次日再试');
    db.prepare('INSERT INTO map_quota VALUES (?,?,?,1) ON CONFLICT(day,owner_id,bucket) DO UPDATE SET count=count+1').run(day, owner, bucket);
    db.prepare('DELETE FROM map_quota WHERE day<?').run(new Date(stamp - 30 * 86400_000).toISOString().slice(0, 10));
  })();

  async function upstream(path: string, params: Record<string, string>, owner: string, bucket: Bucket, cacheable = false): Promise<Record<string, unknown>> {
    const cacheKey = cacheable ? `${path}?${sorted(params).map(([k, v]) => `${k}=${v}`).join('&')}` : '';
    if (cacheKey) {
      const hit = cache.get(cacheKey);
      if (hit && now().getTime() - hit.at < cacheMs) return hit.data;
      if (hit) cache.delete(cacheKey);
    }
    if (!options.key?.trim()) fail(503, 'MAPS_CONFIG', '尚未配置腾讯地图 WebService Key，可先手填地址');
    if (active >= MAX_CONCURRENT) fail(429, 'MAPS_BUSY', '地图查询正在处理中，请稍后再试');
    consume(owner, bucket); active++;
    const entries = sorted({ ...params, key: options.key });
    const url = new URL(path, 'https://apis.map.qq.com');
    for (const [k, v] of entries) url.searchParams.set(k, v);
    if (options.sk) url.searchParams.set('sig', createHash('md5').update(`${path}?${entries.map(([k, v]) => `${k}=${v}`).join('&')}${options.sk}`).digest('hex'));
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
    try {
      const res = await fetchImpl(url, { signal: controller.signal, redirect: 'error', headers: { Accept: 'application/json', 'x-legacy-url-decode': 'no' } });
      if (!res.ok) { await res.body?.cancel(); fail(res.status === 429 ? 429 : 502, 'MAPS_UPSTREAM', '腾讯地图暂时不可用，请稍后再试'); }
      if (Number(res.headers.get('content-length')) > 2 * 1024 * 1024) { await res.body?.cancel(); fail(502, 'MAPS_RESPONSE', '地图返回资料过大'); }
      const reader = res.body?.getReader(); if (!reader) fail(502, 'MAPS_RESPONSE', '地图未返回资料');
      const chunks: Uint8Array[] = []; let size = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 2 * 1024 * 1024) { await reader.cancel(); fail(502, 'MAPS_RESPONSE', '地图返回资料过大'); } chunks.push(value); }
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      if (!data || !Number.isInteger(data.status)) fail(502, 'MAPS_RESPONSE', '地图返回格式异常');
      if (data.status !== 0) fail(503, 'MAPS_UPSTREAM', '腾讯地图拒绝本次查询，请检查权限、签名与额度');
      if (cacheKey) {
        const stamp = now().getTime();
        cache.set(cacheKey, { at: stamp, data });
        if (cache.size > 200) for (const [k, v] of cache) if (stamp - v.at >= cacheMs) cache.delete(k);
      }
      return data;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (controller.signal.aborted) fail(504, 'MAPS_TIMEOUT', '腾讯地图查询超时，请稍后再试');
      fail(502, 'MAPS_UPSTREAM', '腾讯地图连接失败，请稍后再试');
    } finally { clearTimeout(timer); active--; }
  }
  return {
    async search(input: unknown, owner: string) {
      const p = searchSchema.parse(input);
      if (Buffer.byteLength(p.keyword) > 96) fail(400, 'VALIDATION', '搜索关键词过长');
      const d = await upstream('/ws/place/v1/search', { keyword: p.keyword, ...scopeOf(p), page_size: String(PAGE_SIZE), page_index: String(p.page) }, owner, 'search', true);
      if (!Array.isArray(d.data) || d.data.length > PAGE_SIZE || !Number.isSafeInteger(d.count) || Number(d.count) < 0) fail(502, 'MAPS_RESPONSE', '地图地点列表格式异常');
      return { places: d.data.map(normalize), hasMore: p.page * PAGE_SIZE < Math.min(Number(d.count), MAX_RESULTS) };
    },
    async suggest(input: unknown, owner: string) {
      const p = suggestSchema.parse(input);
      if (Buffer.byteLength(p.keyword) > 96) fail(400, 'VALIDATION', '搜索关键词过长');
      const params: Record<string, string> = { keyword: p.keyword, region_fix: '0', page_size: String(SUGGEST_PAGE_SIZE), page_index: String(p.page) };
      if (p.center) params.location = `${p.center.lat},${p.center.lng}`;
      if (p.region) params.region = p.region;
      const d = await upstream('/ws/place/v1/suggestion', params, owner, 'suggest', true);
      if (!Array.isArray(d.data) || d.data.length > SUGGEST_PAGE_SIZE || !Number.isSafeInteger(d.count) || Number(d.count) < 0) fail(502, 'MAPS_RESPONSE', '地图联想列表格式异常');
      return { places: d.data.map(normalize), hasMore: p.page * SUGGEST_PAGE_SIZE < Math.min(Number(d.count), MAX_RESULTS) };
    },
    async detail(input: unknown, owner: string) {
      const p = z.object({ providerId: z.string().min(1).max(200).regex(/^[^;,]+$/) }).strict().parse(input);
      const d = await upstream('/ws/place/v1/detail', { id: p.providerId }, owner, 'search');
      const rows = Array.isArray(d.data) ? d.data : d.result ? [d.result] : [];
      if (rows.length !== 1) fail(502, 'MAPS_RESPONSE', '地图地点详情格式异常');
      const place = normalize(rows[0]);
      if (place.location.providerId !== p.providerId) fail(502, 'MAPS_RESPONSE', '地图地点标识不一致');
      return place;
    },
    async reverse(input: unknown, owner: string) {
      const p = coordinatesSchema.strict().parse(input);
      const d = await upstream('/ws/geocoder/v1/', { location: `${p.lat},${p.lng}` }, owner, 'search');
      const result = z.object({
        address: z.string().max(300),
        ad_info: z.object({ city: z.string().max(60).optional(), district: z.string().max(60).optional(), adcode: z.string().max(20).optional() }).optional()
      }).safeParse(d.result);
      if (!result.success) fail(502, 'MAPS_RESPONSE', '地图未能解析地址，可以手动填写');
      return {
        address: result.data.address,
        city: result.data.ad_info?.city ?? '',
        district: result.data.ad_info?.district ?? '',
        adcode: result.data.ad_info?.adcode ?? '',
        location: { ...p, crs: 'GCJ-02', source: 'manual' } as FoodLocation
      };
    },
    async translate(input: unknown, owner: string) {
      const p = coordinatesSchema.strict().parse(input);
      const d = await upstream('/ws/coord/v1/translate', { locations: `${p.lat},${p.lng}`, type: '1' }, owner, 'search');
      const result = z.array(coordinatesSchema).length(1).safeParse(d.locations);
      if (!result.success) fail(502, 'MAPS_RESPONSE', '定位坐标转换失败，请在地图上手动浏览');
      return { ...result.data[0], crs: 'GCJ-02' as const };
    }
  };
}

export function mapsRouter(db: FoodDB, config: MapsConfig = {}, fetchImpl?: typeof fetch) {
  const router = Router(); const maps = createMaps({ db, ...config, fetchImpl });
  router.get('/config', (_req, res) => res.json({ data: { jsKey: config.jsKey ?? '', searchEnabled: !!config.key?.trim(), provider: 'tencent' } }));
  for (const operation of ['search', 'suggest', 'detail', 'reverse', 'translate'] as const) router.post(`/${operation}`, async (req, res) => res.json({ data: await maps[operation](req.body, req.identity!.ownerId) }));
  return router;
}
