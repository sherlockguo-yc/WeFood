import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wefood-people-'));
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

describe('人物排序与待探店筛选', () => {
  it('人物可调整顺序，排序列表不完整或含未知人物时拒绝', async () => {
    const f = fixture(); const a = await setup(f);
    const me = (await f.agent.get('/api/people')).body.data[0];
    const kid = (await f.agent.post('/api/people').set(a).send({ name: '小宝' })).body.data;
    const mate = (await f.agent.post('/api/people').set(a).send({ name: '同事' })).body.data;
    expect((await f.agent.get('/api/people')).body.data.map((p: { name: string }) => p.name)).toEqual(['我', '小宝', '同事']);
    expect((await f.agent.post('/api/people/reorder').set(a).send({ order: [kid.id, me.id, mate.id] })).status).toBe(200);
    expect((await f.agent.get('/api/people')).body.data.map((p: { name: string }) => p.name)).toEqual(['小宝', '我', '同事']);
    expect((await f.agent.post('/api/people/reorder').set(a).send({ order: [kid.id] })).status).toBe(400);
    expect((await f.agent.post('/api/people/reorder').set(a).send({ order: [kid.id, me.id, 'unknown'] })).status).toBe(400);
    expect((await f.agent.post('/api/people/reorder').set(a).send({ order: [kid.id, kid.id, me.id] })).status).toBe(400);
  });
  it('推荐可按待探店状态筛选，非法参数被拒绝', async () => {
    const f = fixture(); const a = await setup(f);
    await f.agent.post('/api/restaurants').set(a).send({ name: '去过的店' });
    await f.agent.post('/api/restaurants').set(a).send({ name: '想去的店', wantToVisit: true });
    const names = async (query: string) => (await f.agent.get(`/api/discover${query}`)).body.data.results.map((r: { restaurant: { name: string } }) => r.restaurant.name);
    expect(await names('')).toHaveLength(2);
    expect(await names('?wish=want')).toEqual(['想去的店']);
    expect(await names('?wish=visited')).toEqual(['去过的店']);
    expect((await f.agent.get('/api/discover?wish=bogus')).status).toBe(400);
  });
});
