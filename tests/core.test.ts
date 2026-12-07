import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';
import { expiryFrom } from '../server/shares.js';

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wefood-test-'));
  const db = openDatabase(dir);
  const app = createApp({ db, dataDir: dir, setupToken: 'test-setup-only', origins: ['http://localhost'], secureCookie: false });
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { app, db, agent: request.agent(app) };
}
async function setup(f: ReturnType<typeof fixture>) {
  const h = await f.agent.get('/api/auth/status');
  const headers = { Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf };
  const r = await f.agent.post('/api/auth/setup').set(headers).send({ username: 'tester', password: 'test-password-123', setupToken: 'test-setup-only' });
  expect(r.status).toBe(201);
  return { Origin: 'http://localhost', 'X-CSRF-Token': r.body.data.csrf };
}

describe('账号及记忆库', () => {
  it('多设备独立会话，当前设备退出不影响另一个设备', async () => {
    const f = fixture(); const a = await setup(f); const other = request.agent(f.app);
    const h = await other.get('/api/auth/status');
    const login = await other.post('/api/auth/login').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'tester', password: 'test-password-123', device: '另一台手机' });
    expect(login.status).toBe(200);
    expect((await f.agent.post('/api/auth/logout').set(a)).status).toBe(200);
    expect((await f.agent.get('/api/auth/me')).status).toBe(401);
    expect((await other.get('/api/auth/me')).status).toBe(200);
  });
  it('同一浏览器重复登录合并会话，不会留下多条记录', async () => {
    const f = fixture(); const a = await setup(f);
    await f.agent.post('/api/auth/logout').set(a);
    const other = request.agent(f.app);
    const h = await other.get('/api/auth/status');
    const headers = { Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf };
    const body = { username: 'tester', password: 'test-password-123', device: 'Android · Chrome', clientId: 'browser-a' };
    const first = await other.post('/api/auth/login').set(headers).send(body);
    expect(first.status).toBe(200);
    expect((await other.post('/api/auth/login').set({ ...headers, 'X-CSRF-Token': first.body.data.csrf }).send(body)).status).toBe(200);
    const sessions = await other.get('/api/auth/sessions');
    expect(sessions.body.data).toHaveLength(1);
    expect(sessions.body.data[0]).toMatchObject({ device: 'Android · Chrome' });
    expect(typeof sessions.body.data[0].createdAt).toBe('number');
  });
  it('拒绝跨站写入和非法关联，幂等保存并检测版本冲突', async () => {
    const f = fixture(); const headers = await setup(f);
    expect((await f.agent.post('/api/restaurants').set({ ...headers, Origin: 'https://evil.example' }).send({ name: '店' })).status).toBe(403);
    const body = { name: '好吃的小店', address: '测试路 1 号', tags: ['清淡'] };
    const created = await f.agent.post('/api/restaurants').set({ ...headers, 'Idempotency-Key': 'test-save-key' }).send(body);
    expect(created.status).toBe(201);
    const replay = await f.agent.post('/api/restaurants').set({ ...headers, 'Idempotency-Key': 'test-save-key' }).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(created.body.data.id);
    expect((await f.agent.get('/api/restaurants')).body.data).toHaveLength(1);
    expect((await f.agent.post('/api/dishes').set(headers).send({ name: '清蒸鱼', restaurantId: 'nonexistent' })).status).toBe(404);
    const restaurant = created.body.data;
    expect((await f.agent.put(`/api/restaurants/${restaurant.id}`).set(headers).send({ name: '新名字', version: restaurant.version })).status).toBe(200);
    expect((await f.agent.put(`/api/restaurants/${restaurant.id}`).set(headers).send({ name: '覆盖', version: restaurant.version })).status).toBe(409);
  });
  it('待探店标记默认关闭，可保存和切换', async () => {
    const f = fixture(); const headers = await setup(f);
    const ordinary = (await f.agent.post('/api/restaurants').set(headers).send({ name: '普通店' })).body.data;
    expect(ordinary.wantToVisit).toBe(false);
    const wish = (await f.agent.post('/api/restaurants').set(headers).send({ name: '想去的店', wantToVisit: true })).body.data;
    expect(wish.wantToVisit).toBe(true);
    const visited = await f.agent.put(`/api/restaurants/${wish.id}`).set(headers).send({ wantToVisit: false, version: wish.version });
    expect(visited.status).toBe(200);
    expect(visited.body.data.wantToVisit).toBe(false);
    const listed = (await f.agent.get('/api/restaurants')).body.data as { id: string; wantToVisit: boolean }[];
    expect(listed.find(r => r.id === wish.id)?.wantToVisit).toBe(false);
  });
  it('独立账号不能读取、引用或分享别人的对象', async () => {
    const f = fixture(); const a = await setup(f);
    const restaurant = (await f.agent.post('/api/restaurants').set(a).send({ name: '私人的店' })).body.data;
    const invite = (await f.agent.post('/api/auth/invites').set(a).send({})).body.data;
    const other = request.agent(f.app); const h = await other.get('/api/auth/status');
    const signup = await other.post('/api/auth/register').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'friend', password: 'other-password-123', invite: invite.token });
    expect(signup.status).toBe(201); const b = { Origin: 'http://localhost', 'X-CSRF-Token': signup.body.data.csrf };
    expect((await other.get(`/api/restaurants/${restaurant.id}`)).status).toBe(404);
    expect((await other.post('/api/dishes').set(b).send({ name: '菜', restaurantId: restaurant.id })).status).toBe(404);
    expect((await other.post('/api/shares').set(b).send({ title: '分享', restaurants: [restaurant.id], period: { unit: 'day', count: 7 } })).status).toBe(404);
    expect((await other.get('/api/restaurants')).body.data).toHaveLength(0);
  });
  it('默认位置保存在账号，换设备登录后仍然可用', async () => {
    const f = fixture(); const a = await setup(f);
    const home = { address: '深圳市南山区科技园', location: { lat: 22.5405, lng: 113.9345, crs: 'GCJ-02', source: 'manual' } };
    expect((await request(f.app).get('/api/settings/home')).status).toBe(401);
    const saved = await f.agent.put('/api/settings/home').set(a).send(home);
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject(home);
    expect((await f.agent.get('/api/auth/status')).body.data.home).toMatchObject(home);

    const other = request.agent(f.app); const h = await other.get('/api/auth/status');
    const login = await other.post('/api/auth/login').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'tester', password: 'test-password-123', device: '另一台手机' });
    expect(login.status).toBe(200);
    expect((await other.get('/api/settings/home')).body.data).toMatchObject(home);

    const b = { Origin: 'http://localhost', 'X-CSRF-Token': login.body.data.csrf };
    expect((await other.put('/api/settings/home').set(b).send({ ...home, address: '' })).status).toBe(400);
    expect((await other.put('/api/settings/home').set(b).send({ ...home, location: { ...home.location, lat: 200 } })).status).toBe(400);
    expect((await other.delete('/api/settings/home').set(b)).status).toBe(200);
    expect((await f.agent.get('/api/settings/home')).body.data).toBe(null);
    expect((await f.agent.get('/api/auth/status')).body.data.home).toBe(null);
  });
  it('默认位置只属于设置的账号', async () => {
    const f = fixture(); const a = await setup(f);
    expect((await f.agent.put('/api/settings/home').set(a).send({ address: '杭州市西湖区', location: { lat: 30.259, lng: 120.13, crs: 'GCJ-02', source: 'manual' } })).status).toBe(200);
    const invite = (await f.agent.post('/api/auth/invites').set(a).send({})).body.data;
    const other = request.agent(f.app); const h = await other.get('/api/auth/status');
    const signup = await other.post('/api/auth/register').set({ Origin: 'http://localhost', 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'friend', password: 'other-password-123', invite: invite.token });
    expect(signup.status).toBe(201);
    expect((await other.get('/api/settings/home')).body.data).toBe(null);
  });
});

describe('公开快照', () => {
  it('按日历月计算期限，月末及永久正确', () => {
    expect(expiryFrom({ unit: 'month', count: 1 }, new Date('2026-01-31T10:00:00+08:00'))).toBe('2026-02-28T02:00:00.000Z');
    expect(expiryFrom({ unit: 'forever', count: 1 })).toBe(null);
  });
  it('快照独立且撤销后正文不可读', async () => {
    const f = fixture(); const headers = await setup(f);
    const r = (await f.agent.post('/api/restaurants').set(headers).send({ name: '值得推荐', note: '私人秘密', tags: ['清淡'] })).body.data;
    const share = (await f.agent.post('/api/shares').set(headers).send({ title: '我的推荐', restaurants: [r.id], period: { unit: 'day', count: 7 } })).body.data;
    const publicRead = await request(f.app).get(`/api/public/shares/${share.token}`);
    expect(publicRead.status).toBe(200);
    expect(JSON.stringify(publicRead.body)).not.toContain('私人秘密');
    await f.agent.put(`/api/restaurants/${r.id}`).set(headers).send({ name: '修改后的名字', version: r.version });
    expect((await request(f.app).get(`/api/public/shares/${share.token}`)).body.data.restaurants[0].name).toBe('值得推荐');
    await f.agent.delete(`/api/shares/${share.id}`).set(headers);
    expect((await request(f.app).get(`/api/public/shares/${share.token}`)).status).toBe(410);
  });
});
