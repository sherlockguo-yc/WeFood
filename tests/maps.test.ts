import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { createMaps, type MapsConfig } from '../server/maps.js';
import { clusterPoints, formatDistance, locationSchema, nameMatches, rankPlaces } from '../shared/geo.js';
const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach(fn => fn()));
function fixture(maps: MapsConfig = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wefood-maps-')); const db = openDatabase(dir);
  cleanup.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { db, dir, app: createApp({ db, dataDir: dir, setupToken: 'maps-setup-token', origins: ['http://localhost'], secureCookie: false, maps }) };
}
async function login(f: ReturnType<typeof fixture>) {
  const agent = request.agent(f.app); const h = await agent.get('/api/auth/status');
  const r = await agent.post('/api/auth/setup').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'mapsuser', password: 'maps-password-123', setupToken: 'maps-setup-token' });
  return { agent, headers: { Origin: 'http://localhost', 'X-CSRF-Token': r.body.data.csrf } };
}
const point = { lat: 23.13, lng: 113.32, crs: 'GCJ-02' as const, source: 'manual' as const };
const gcj = { lat: 23.13, lng: 113.32, crs: 'GCJ-02' as const };
describe('位置与地址', () => {
  it('同账号同腾讯POI重复加入复用，跨账号不共享，同名不同分店不合并', async () => {
    const f = fixture(); const { agent, headers } = await login(f);
    const body = { name: '同名店', address: '天河路 1 号', location: { ...point, source: 'tencent', providerId: 'same-poi' } };
    const first = await agent.post('/api/restaurants').set(headers).send(body);
    const second = await agent.post('/api/restaurants').set(headers).send({ ...body, note: '不可覆盖原记录' });
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(second.body.data.note).toBe('');
    const branch = await agent.post('/api/restaurants').set(headers).send({ ...body, location: { ...body.location, providerId: 'other-poi' } });
    expect(branch.body.data.id).not.toBe(first.body.data.id);
    expect((await agent.put(`/api/restaurants/${branch.body.data.id}`).set(headers).send({ location: body.location, version: 1 })).status).toBe(409);
    expect((await agent.get(`/api/restaurants/${branch.body.data.id}`)).body.data.location.providerId).toBe('other-poi');
    const invite = (await agent.post('/api/auth/invites').set(headers)).body.data.token;
    const other = request.agent(f.app); const h = await other.get('/api/auth/status');
    const auth = await other.post('/api/auth/register').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'friend', password: 'maps-password-123', invite });
    const privateCopy = await other.post('/api/restaurants').set({ Origin: 'http://localhost', 'X-CSRF-Token': auth.body.data.csrf }).send(body);
    expect(privateCopy.body.data.id).not.toBe(first.body.data.id);
  });
  it('位置严格标记坐标系，密集点聚合，高缩放展开', () => {
    expect(locationSchema.safeParse({ ...point, crs: 'WGS-84' }).success).toBe(false);
    expect(locationSchema.safeParse({ ...point, lat: NaN }).success).toBe(false);
    const points = [{ id: 'a', ...point }, { id: 'b', ...point, lng: point.lng + .001 }];
    expect(clusterPoints(points, 8)).toHaveLength(1);
    expect(clusterPoints(points, 19)).toHaveLength(2);
  });
  it('候选排序把店名命中的排前面，距离格式可读', () => {
    const places = [{ name: '乌君(领展中心城店)' }, { name: '同仁四季椰子鸡(福田车公庙店)' }];
    expect(rankPlaces(places, '同仁四季').map(p => p.name)).toEqual(['同仁四季椰子鸡(福田车公庙店)', '乌君(领展中心城店)']);
    expect(nameMatches({ name: '同仁四季椰子鸡' }, '同仁四季')).toBe(true);
    expect(nameMatches({ name: '乌君(领展中心城店)' }, '同仁四季')).toBe(false);
    expect(formatDistance(579.78)).toBe('580 m');
    expect(formatDistance(3560)).toBe('3.6 km');
    expect(formatDistance(13016)).toBe('13 km');
  });
  it('无密钥时明确返回未配置，查询接口需认证', async () => {
    const f = fixture(); const { agent } = await login(f);
    expect((await request(f.app).get('/api/maps/config')).status).toBe(401);
    expect((await agent.get('/api/maps/config')).body.data).toMatchObject({ jsKey: '', searchEnabled: false });
  });
});
describe('腾讯适配器（模拟响应，不是真实上游验证）', () => {
  it('只向固定上游发送地理字段，规范化 POI；按北京时间配额持久化', async () => {
    const f = fixture();
    const fetchImpl = vi.fn(async (_input: string | URL | Request) => new Response(JSON.stringify({ status: 0, count: 1, data: [{ id: 'poi1', title: '真实字段样本', address: '路 1 号', location: point, category: '餐饮' }] })));
    const maps = createMaps({ db: f.db, key: 'server-only', sk: 'sign-only', dailyLimit: 2, userDailyLimit: 1, fetchImpl, now: () => new Date('2026-10-28T23:00:00+08:00') });
    const r = await maps.search({ keyword: '粥', region: '广州' }, 'owner');
    expect(r.places[0]).toMatchObject({ name: '真实字段样本', location: { crs: 'GCJ-02', source: 'tencent', providerId: 'poi1' } });
    const url = new URL(fetchImpl.mock.calls[0]?.[0] as unknown as string);
    expect(url.origin).toBe('https://apis.map.qq.com');
    expect(url.searchParams.get('boundary')).toBe('region(广州,0)');
    expect(url.searchParams.get('page_size')).toBe('20');
    expect(url.searchParams.get('sig')).toHaveLength(32);
    await expect(maps.search({ keyword: '面', region: '广州' }, 'owner')).rejects.toMatchObject({ code: 'MAPS_QUOTA' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('中心搜索默认 1 公里起自动扩大并按距离排序，不混用区域或GPS坐标', async () => {
    const f = fixture(); const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({ status: 0, count: 0, data: [] })));
    const maps = createMaps({ db: f.db, key: 'test-key', fetchImpl });
    await maps.search({ keyword: '底图好店', center: gcj }, 'owner');
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.searchParams.get('boundary')).toBe('nearby(23.13,113.32,1000,1)');
    expect(url.searchParams.get('orderby')).toBe('_distance');
    await expect(maps.search({ keyword: '店', region: '广州', center: gcj }, 'owner')).rejects.toThrow();
    await expect(maps.search({ keyword: '店', center: { lat: 23.13, lng: 113.32, crs: 'WGS-84' } }, 'owner')).rejects.toThrow();
    await expect(maps.search({ keyword: '店' }, 'owner')).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('视窗搜索用 rectangle，中心搜索可关闭自动扩大', async () => {
    const f = fixture(); const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({ status: 0, count: 0, data: [] })));
    const maps = createMaps({ db: f.db, key: 'test-key', fetchImpl });
    const viewport = { sw: { lat: 22.53, lng: 114.02 }, ne: { lat: 22.54, lng: 114.035 } };
    await maps.search({ keyword: '店', viewport }, 'owner');
    const rect = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(rect.searchParams.get('boundary')).toBe('rectangle(22.53,114.02,22.54,114.035)');
    expect(rect.searchParams.get('orderby')).toBeNull();
    await maps.search({ keyword: '店', center: gcj, radiusMeters: 500, autoExtend: false }, 'owner');
    expect(new URL(String(fetchImpl.mock.calls[1][0])).searchParams.get('boundary')).toBe('nearby(23.13,113.32,500,0)');
    await expect(maps.search({ keyword: '店', region: '广州', viewport }, 'owner')).rejects.toThrow();
  });
  it('输入联想走 suggestion 接口、带定位偏置与距离，且不占用搜索配额', async () => {
    const f = fixture();
    const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({ status: 0, count: 2, data: [
      { id: 's1', title: '同仁四季椰子鸡(福田车公庙店)', address: '泰然四路113号', category: '美食', location: { lat: 22.53257, lng: 114.02575 }, city: '深圳市', district: '福田区', _distance: 3560.12 },
      { id: 's2', title: '乌君(领展中心城店)', address: '同仁四季隔壁', category: '美食', location: { lat: 22.536294, lng: 114.058835 }, city: '深圳市', district: '福田区', _distance: 579.78 }
    ] })));
    const maps = createMaps({ db: f.db, key: 'test-key', fetchImpl, userDailyLimit: 1, suggestUserDailyLimit: 2 });
    const r = await maps.suggest({ keyword: '同仁四季', center: { lat: 22.5415, lng: 114.059, crs: 'GCJ-02' } }, 'owner');
    expect(r.places[0]).toMatchObject({ name: '同仁四季椰子鸡(福田车公庙店)', distance: 3560, city: '深圳市', district: '福田区' });
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.pathname).toBe('/ws/place/v1/suggestion');
    expect(url.searchParams.get('location')).toBe('22.5415,114.059');
    expect(url.searchParams.get('region_fix')).toBe('0');
    expect(url.searchParams.get('page_size')).toBe('10');
    await expect(maps.search({ keyword: '同仁四季', center: { lat: 22.5415, lng: 114.059, crs: 'GCJ-02' } }, 'owner')).resolves.toBeTruthy();
    await expect(maps.suggest({ keyword: '同仁', center: { lat: 22.5415, lng: 114.059, crs: 'GCJ-02' } }, 'owner')).resolves.toBeTruthy();
    await expect(maps.suggest({ keyword: '同仁堂', center: { lat: 22.5415, lng: 114.059, crs: 'GCJ-02' } }, 'owner')).rejects.toMatchObject({ code: 'MAPS_QUOTA' });
  });
  it('同一查询短时缓存命中不重复请求也不重复计费', async () => {
    const f = fixture();
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ status: 0, count: 1, data: [{ id: 'p1', title: '店', address: '路', location: point, category: '餐饮' }] })));
    const maps = createMaps({ db: f.db, key: 'test-key', fetchImpl, userDailyLimit: 1, cacheMs: 60_000 });
    await maps.search({ keyword: '粥', center: gcj }, 'owner');
    await expect(maps.search({ keyword: '粥', center: gcj }, 'owner')).resolves.toMatchObject({ places: [{ name: '店' }] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((f.db.prepare('SELECT COALESCE(SUM(count),0) n FROM map_quota').get() as { n: number }).n).toBe(1);
    await expect(maps.search({ keyword: '面', center: gcj }, 'owner')).rejects.toMatchObject({ code: 'MAPS_QUOTA' });
  });
  it('每页 20 条，超过上限或列表超长明确失败', async () => {
    const f = fixture();
    const row = (i: number) => ({ id: `p${i}`, title: `店${i}`, address: '路', location: point, category: '餐饮' });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ status: 0, count: 49, data: Array.from({ length: 20 }, (_, i) => row(i)) })));
    const maps = createMaps({ db: f.db, key: 'test-key', fetchImpl });
    const r = await maps.search({ keyword: '店', region: '广州' }, 'owner');
    expect(r.places).toHaveLength(20); expect(r.hasMore).toBe(true);
    const tooMany = createMaps({ db: f.db, key: 'test-key', fetchImpl: async () => new Response(JSON.stringify({ status: 0, count: 30, data: Array.from({ length: 21 }, (_, i) => row(i)) })) });
    await expect(tooMany.search({ keyword: '面', region: '广州' }, 'owner')).rejects.toMatchObject({ code: 'MAPS_RESPONSE' });
  });
  it('逆编码保留点击坐标并返回行政区划，GPS 转换使用 type=1，异常不泄露秘密', async () => {
    const f = fixture();
    const fetchImpl = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(String(url).includes('/geocoder/')
      ? { status: 0, result: { address: '广东省深圳市福田区泰然六路', ad_info: { city: '深圳市', district: '福田区', adcode: '440304', location: { lat: 10, lng: 10 } } } }
      : { status: 0, locations: [{ lat: 23.131, lng: 113.321 }] })));
    const maps = createMaps({ db: f.db, key: 'private-server-key', fetchImpl });
    await expect(maps.reverse({ lat: 22.53257, lng: 114.02575 }, 'owner')).resolves.toMatchObject({ address: '广东省深圳市福田区泰然六路', city: '深圳市', district: '福田区', adcode: '440304', location: { lat: 22.53257, lng: 114.02575 } });
    expect((await maps.translate({ lat: 23.13, lng: 113.32 }, 'owner')).lat).toBe(23.131);
    expect(new URL(String(fetchImpl.mock.calls[1]?.[0])).searchParams.get('type')).toBe('1');
    const bad = createMaps({ db: f.db, key: 'private-server-key', fetchImpl: async () => { throw new Error('private-server-key'); } });
    await expect(bad.search({ keyword: '店', region: '广州' }, 'owner')).rejects.toMatchObject({ message: '腾讯地图连接失败，请稍后再试' });
  });
  it('浏览器仅获取 JS Key，不泄露服务端 Key/SK；跨站不能消耗额度', async () => {
    const f = fixture({ jsKey: 'public-js-test', key: 'private-web-key', sk: 'private-sign-key' });
    const { agent, headers } = await login(f);
    const config = await agent.get('/api/maps/config');
    expect(config.body.data.jsKey).toBe('public-js-test');
    expect(JSON.stringify(config.body)).not.toMatch(/private-web-key|private-sign-key/);
    expect((await agent.post('/api/maps/search').set({ ...headers, Origin: 'https://evil.example' }).send({ keyword: '店', region: '广州' })).status).toBe(403);
    expect((f.db.prepare('SELECT count(*) n FROM map_quota').get() as { n: number }).n).toBe(0);
  });
  it('超时及无效上游响应明确失败，不自动重试', async () => {
    const f = fixture();
    const fetchImpl = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('cancelled')))));
    const maps = createMaps({ db: f.db, key: 'test-only', fetchImpl, timeoutMs: 10 });
    await expect(maps.search({ keyword: '店', region: '广州' }, 'owner')).rejects.toMatchObject({ code: 'MAPS_TIMEOUT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const malformed = createMaps({ db: f.db, key: 'test-only', fetchImpl: async () => new Response(JSON.stringify({ status: 0, count: 1, data: [{ id: 'x', title: '店', location: { lat: 100, lng: 0 } }] })) });
    await expect(malformed.search({ keyword: '店', region: '广州' }, 'owner')).rejects.toMatchObject({ code: 'MAPS_RESPONSE' });
  });
  it('配额重建适配器后仍有效，北京时间次日重置', async () => {
    const f = fixture(); let clock = new Date('2026-10-28T23:59:59+08:00');
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ status: 0, count: 0, data: [] })));
    const opts = { db: f.db, key: 'test-only', fetchImpl, userDailyLimit: 1, now: () => clock };
    await createMaps(opts).search({ keyword: '店', region: '广州' }, 'owner');
    await expect(createMaps(opts).search({ keyword: '面', region: '广州' }, 'owner')).rejects.toMatchObject({ code: 'MAPS_QUOTA' });
    clock = new Date('2026-10-29T00:00:01+08:00');
    await expect(createMaps(opts).search({ keyword: '粥', region: '广州' }, 'owner')).resolves.toMatchObject({ places: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
