import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); });
const O = 'http://localhost';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wefood-brand-'));
  const db = openDatabase(dir);
  const app = createApp({ db, dataDir: dir, setupToken: 'test-setup-only', origins: [O], secureCookie: false });
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { app, db, dir };
}
async function owner(app: ReturnType<typeof fixture>['app']) {
  const agent = request.agent(app);
  const h = await agent.get('/api/auth/status');
  const r = await agent.post('/api/auth/setup').set({ Origin: O, 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'owner', password: 'owner-password-1', setupToken: 'test-setup-only' });
  return { agent, headers: { Origin: O, 'X-CSRF-Token': r.body.data.csrf } };
}
async function friend(app: ReturnType<typeof fixture>['app'], admin: Awaited<ReturnType<typeof owner>>) {
  const invite = (await admin.agent.post('/api/auth/invites').set(admin.headers).send({})).body.data.token;
  const agent = request.agent(app);
  const h = await agent.get('/api/auth/status');
  const r = await agent.post('/api/auth/register').set({ Origin: O, 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'friend', password: 'friend-password-1', invite });
  return { agent, headers: { Origin: O, 'X-CSRF-Token': r.body.data.csrf } };
}

describe('连锁品牌', () => {
  it('同品牌共享菜品和菜品评价，店铺整体评价仍按分店', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0];
    const rA = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '金记炒冰·新坛店', brandName: '金记炒冰' })).body.data;
    const rB = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '金记炒冰·万象店', brandName: '金记炒冰' })).body.data;
    expect(rA.brandId).toBeTruthy();
    expect(rA.brandId).toBe(rB.brandId);

    const dishA = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '芒果炒冰', restaurantId: rA.id })).body.data;
    const dishB = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '芒果炒冰', restaurantId: rB.id })).body.data;
    expect(dishB.id).toBe(dishA.id);

    const rated = await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rA.id, personId: me.id, dishId: dishA.id, feeling: 'like', note: '好吃' });
    expect(rated.status).toBe(201);
    const ovB = (await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data;
    expect(ovB.dishes.map((d: { id: string }) => d.id)).toContain(dishA.id);
    expect(ovB.opinions.find((o: { dishId?: string }) => o.dishId === dishA.id)).toMatchObject({ feeling: 'like', note: '好吃' });

    const again = await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rB.id, personId: me.id, dishId: dishA.id, feeling: 'good', note: '还是好吃', version: rated.body.data.version });
    expect(again.status).toBe(201);
    expect(again.body.data.id).toBe(rated.body.data.id);
    expect((await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data.opinions.filter((o: { dishId?: string }) => o.dishId === dishA.id)).toHaveLength(1);

    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rA.id, personId: me.id, feeling: 'like', note: '环境好' });
    const ovB2 = (await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data;
    expect(ovB2.opinions.some((o: { dishId?: string; note: string }) => !o.dishId && o.note === '环境好')).toBe(false);
    const ovA2 = (await a.agent.get(`/api/restaurants/${rA.id}/overview`)).body.data;
    expect(ovA2.opinions.some((o: { dishId?: string; note: string }) => !o.dishId && o.note === '环境好')).toBe(true);

    const foundA = (await a.agent.get(`/api/discover?people=${me.id}`)).body.data.results.find((x: { restaurant: { id: string } }) => x.restaurant.id === rA.id);
    const foundB = (await a.agent.get(`/api/discover?people=${me.id}`)).body.data.results.find((x: { restaurant: { id: string } }) => x.restaurant.id === rB.id);
    expect(foundA.mustOrder).toContain('芒果炒冰');
    expect(foundB.mustOrder).toContain('芒果炒冰');
    expect(foundB.rated).toBe(true);

    const share = (await a.agent.post('/api/shares').set(a.headers).send({ title: '连锁推荐', restaurants: [rB.id], period: { unit: 'day', count: 7 } })).body.data;
    const pub = await request(app).get(`/api/public/shares/${share.token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.data.restaurants[0].dishes[0].opinions[0]).toMatchObject({ feeling: 'good', note: '还是好吃' });
    expect(pub.body.data.restaurants[0].opinions).toHaveLength(0);
  });

  it('给已有分店设置同一品牌时合并同名菜品与评价，重复评价保留最近一次', async () => {
    const { app, db, dir } = fixture();
    const a = await owner(app);
    const people = (await a.agent.get('/api/people')).body.data;
    const me = people[0];
    const gf = (await a.agent.post('/api/people').set(a.headers).send({ name: '女朋友' })).body.data;
    const rA = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '炒冰一号店' })).body.data;
    const rB = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '炒冰二号店' })).body.data;
    const dishA = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '芒果炒冰', restaurantId: rA.id, tags: ['甜'] })).body.data;
    const dishB = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '芒果炒冰', restaurantId: rB.id, tags: ['冰'] })).body.data;
    expect(dishB.id).not.toBe(dishA.id);

    const opA = (await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rA.id, personId: me.id, dishId: dishA.id, feeling: 'like', note: '一号店好' })).body.data;
    const opB = (await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rB.id, personId: me.id, dishId: dishB.id, feeling: 'dislike', note: '二号店更好' })).body.data;
    const opGf = (await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rB.id, personId: gf.id, dishId: dishB.id, feeling: 'like', note: '女朋友喜欢' })).body.data;
    db.prepare('UPDATE opinions SET updated_at=? WHERE id=?').run('2026-01-01T00:00:00.000Z', opA.id);
    db.prepare('UPDATE opinions SET updated_at=? WHERE id=?').run('2026-02-01T00:00:00.000Z', opB.id);
    expect(opGf.id).toBeTruthy();

    const first = await a.agent.put(`/api/restaurants/${rA.id}`).set(a.headers).send({ brandName: '金记炒冰', version: rA.version });
    expect(first.status).toBe(200);
    expect(first.body.data.brandId).toBeTruthy();
    const second = await a.agent.put(`/api/restaurants/${rB.id}`).set(a.headers).send({ brandName: '金记炒冰', version: rB.version });
    expect(second.status).toBe(200);
    expect(second.body.data.brandId).toBe(first.body.data.brandId);

    const dishes = (await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data.dishes as { id: string; tags: string[] }[];
    expect(dishes).toHaveLength(1);
    expect(dishes[0].id).toBe(dishA.id);
    expect([...dishes[0].tags].sort()).toEqual(['冰', '甜'].sort());
    const ops = (await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data.opinions as { personId: string; dishId?: string; feeling: string; note: string }[];
    expect(ops.filter(o => o.dishId === dishA.id)).toHaveLength(2);
    expect(ops.find(o => o.personId === me.id)?.note).toBe('二号店更好');
    expect(ops.find(o => o.personId === gf.id)?.note).toBe('女朋友喜欢');
    expect(readdirSync(dir).filter(f => f.startsWith('brand-merge-backup-')).length).toBeGreaterThan(0);
  });

  it('删除共享品牌中的一家分店保留品牌菜品与评价，最后一家才清理', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0];
    const rA = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '金记·A店', brandName: '金记' })).body.data;
    const rB = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '金记·B店', brandName: '金记' })).body.data;
    const dish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '炒冰', restaurantId: rA.id })).body.data;
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rA.id, personId: me.id, dishId: dish.id, feeling: 'like' });
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: rA.id, personId: me.id, feeling: 'good', note: 'A店环境' });

    await a.agent.delete(`/api/restaurants/${rA.id}`).set(a.headers);
    expect((await a.agent.delete(`/api/restaurants/${rA.id}/permanent`).set(a.headers)).status).toBe(200);
    const afterA = (await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data;
    expect(afterA.dishes.map((d: { id: string }) => d.id)).toEqual([dish.id]);
    expect(afterA.opinions.some((o: { dishId?: string }) => o.dishId === dish.id)).toBe(true);
    expect(afterA.opinions.some((o: { dishId?: string }) => !o.dishId)).toBe(false);
    const edited = await a.agent.put(`/api/dishes/${dish.id}`).set(a.headers).send({ name: '炒冰（大份）', version: afterA.dishes[0].version });
    expect(edited.status).toBe(200);
    expect(edited.body.data.name).toBe('炒冰（大份）');
    expect((await a.agent.get(`/api/restaurants/${rB.id}/overview`)).body.data.dishes[0].name).toBe('炒冰（大份）');

    await a.agent.delete(`/api/restaurants/${rB.id}`).set(a.headers);
    expect((await a.agent.delete(`/api/restaurants/${rB.id}/permanent`).set(a.headers)).status).toBe(200);
    expect((await a.agent.get('/api/restaurants?archived=include')).body.data).toHaveLength(0);
    expect((await a.agent.get('/api/dishes')).body.data).toHaveLength(0);
    expect((await a.agent.get('/api/opinions')).body.data).toHaveLength(0);
    expect((await a.agent.get('/api/brands')).body.data).toHaveLength(0);
  });

  it('最后一家分店可以解除或更换品牌，旧品牌被清理', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '临时品牌店', brandName: '临时品牌' })).body.data;
    const dish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '炒冰', restaurantId: r.id })).body.data;
    expect(dish.brandId).toBe(r.brandId);

    const unbranded = await a.agent.put(`/api/restaurants/${r.id}`).set(a.headers).send({ brandName: '', version: r.version });
    expect(unbranded.status).toBe(200);
    expect(unbranded.body.data.brandId).toBe('');
    expect((await a.agent.get('/api/brands')).body.data).toHaveLength(0);
    expect((await a.agent.get(`/api/dishes/${dish.id}`)).body.data.brandId).toBe(r.id);

    const renamed = await a.agent.put(`/api/restaurants/${r.id}`).set(a.headers).send({ brandName: '新品牌', version: unbranded.body.data.version });
    expect(renamed.status).toBe(200);
    expect((await a.agent.get('/api/brands')).body.data.map((b: { name: string }) => b.name)).toEqual(['新品牌']);
    const changed = await a.agent.put(`/api/restaurants/${r.id}`).set(a.headers).send({ brandName: '第三品牌', version: renamed.body.data.version });
    expect(changed.status).toBe(200);
    expect((await a.agent.get('/api/brands')).body.data.map((b: { name: string }) => b.name)).toEqual(['第三品牌']);
    expect((await a.agent.get(`/api/dishes/${dish.id}`)).body.data.brandId).toBe(changed.body.data.brandId);
  });

  it('共享品牌中的分店不能单独换品牌或解除，品牌按账号隔离', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const rA = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '品牌一号店', brandName: '共享品牌' })).body.data;
    await a.agent.post('/api/restaurants').set(a.headers).send({ name: '品牌二号店', brandName: '共享品牌' });
    expect((await a.agent.put(`/api/restaurants/${rA.id}`).set(a.headers).send({ brandName: '另一个品牌', version: rA.version })).status).toBe(409);
    expect((await a.agent.put(`/api/restaurants/${rA.id}`).set(a.headers).send({ brandName: '', version: rA.version })).status).toBe(409);

    const b = await friend(app, a);
    const owned = (await b.agent.post('/api/restaurants').set(b.headers).send({ name: '朋友的店', brandName: '共享品牌' })).body.data;
    expect(owned.brandId).not.toBe(rA.brandId);
    expect((await b.agent.get('/api/brands')).body.data).toHaveLength(1);
    expect((await a.agent.get('/api/brands')).body.data).toHaveLength(1);
  });
});
