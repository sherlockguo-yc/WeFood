import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';
import { loadConfig } from '../server/config.js';

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); });
const O = 'http://localhost';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wefood-test-'));
  const db = openDatabase(dir);
  const app = createApp({ db, dataDir: dir, setupToken: 'test-setup-only', origins: [O], secureCookie: false });
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { app, db };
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
const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#c0603a' } }).png().toBuffer();

describe('配置', () => {
  it('拒绝无效端口与可信来源', () => {
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
    expect(() => loadConfig({ TRUSTED_ORIGINS: 'http://a.example/path' })).toThrow(/TRUSTED_ORIGINS/);
    expect(loadConfig({ PORT: '5000', WEB_PORT: '5001' }).origins).toContain('http://127.0.0.1:5001');
  });
});

describe('初始化与邀请', () => {
  it('初始化令牌错误或重复初始化被拒绝，邀请只能使用一次', async () => {
    const { app } = fixture();
    const a = request.agent(app);
    const h = await a.get('/api/auth/status');
    const bad = await a.post('/api/auth/setup').set({ Origin: O, 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'x1', password: 'password-12345', setupToken: 'wrong-token' });
    expect(bad.status).toBe(403);
    const admin = await owner(app);
    const again = request.agent(app); const h2 = await again.get('/api/auth/status');
    expect((await again.post('/api/auth/setup').set({ Origin: O, 'X-CSRF-Token': h2.body.data.csrf }).send({ username: 'x2', password: 'password-12345', setupToken: 'test-setup-only' })).status).toBe(409);
    const token = (await admin.agent.post('/api/auth/invites').set(admin.headers).send({})).body.data.token;
    const u1 = request.agent(app); const h3 = await u1.get('/api/auth/status');
    expect((await u1.post('/api/auth/register').set({ Origin: O, 'X-CSRF-Token': h3.body.data.csrf }).send({ username: 'u1', password: 'password-12345', invite: token })).status).toBe(201);
    const u2 = request.agent(app); const h4 = await u2.get('/api/auth/status');
    expect((await u2.post('/api/auth/register').set({ Origin: O, 'X-CSRF-Token': h4.body.data.csrf }).send({ username: 'u2', password: 'password-12345', invite: token })).status).toBe(403);
  });
  it('家庭邀请共享数据，成员不能邀请，管理员可移除成员', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '家庭店', address: '测试路 1 号' })).body.data as { id: string };
    const invite = await a.agent.post('/api/auth/family-invites').set(a.headers).send({});
    expect(invite.status).toBe(201);
    const b = request.agent(app);
    const h = await b.get('/api/auth/status');
    const reg = await b.post('/api/auth/register').set({ Origin: O, 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'family1', password: 'family-password-1', familyInvite: invite.body.data.token });
    expect(reg.status).toBe(201);
    const bh = { Origin: O, 'X-CSRF-Token': reg.body.data.csrf };

    expect((await b.get('/api/restaurants')).body.data).toHaveLength(1);
    expect((await b.post('/api/dishes').set(bh).send({ name: '家庭菜', restaurantId: r.id })).status).toBe(201);
    expect((await a.agent.get(`/api/dishes?restaurantId=${r.id}`)).body.data.some((d: { name: string }) => d.name === '家庭菜')).toBe(true);
    const family = (await b.get('/api/auth/family')).body.data as { ownerId: string; members: { id: string; isOwner: boolean }[] };
    expect(family.members).toHaveLength(2);
    expect(family.members.find(m => m.isOwner)?.id).toBe(family.ownerId);
    expect(family.members.find(m => m.id === reg.body.data.user.id)?.isOwner).toBe(false);
    expect((await b.post('/api/auth/family-invites').set(bh).send({})).status).toBe(403);

    expect((await a.agent.delete(`/api/auth/family/members/${reg.body.data.user.id}`).set(a.headers)).status).toBe(200);
    expect((await b.get('/api/restaurants')).status).toBe(401);
    const after = (await a.agent.get('/api/auth/family')).body.data as { members: unknown[] };
    expect(after.members).toHaveLength(1);
  });
  it('已有独立账号没有数据时可以直接加入家庭', async () => {
    const { app } = fixture();
    const a = await owner(app);
    await a.agent.post('/api/restaurants').set(a.headers).send({ name: '家庭店', address: '测试路 2 号' });
    const b = await friend(app, a);
    const invite = (await a.agent.post('/api/auth/family-invites').set(a.headers).send({})).body.data.token;
    expect((await b.agent.post('/api/auth/family/join').set(b.headers).send({ token: invite })).status).toBe(200);
    expect((await b.agent.get('/api/restaurants')).body.data).toHaveLength(1);
    expect((await b.agent.get('/api/auth/family')).body.data.members).toHaveLength(2);
  });
  it('缺少 CSRF 令牌的写请求被拒绝，修改密码后旧会话失效', async () => {
    const { app } = fixture();
    const a = await owner(app);
    expect((await a.agent.post('/api/people').set({ Origin: O }).send({ name: '女朋友' })).status).toBe(403);
    const other = request.agent(app); const h = await other.get('/api/auth/status');
    await other.post('/api/auth/login').set({ Origin: O, 'X-CSRF-Token': h.body.data.csrf }).send({ username: 'owner', password: 'owner-password-1' });
    expect((await a.agent.post('/api/auth/password').set(a.headers).send({ current: 'owner-password-1', password: 'new-password-123' })).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await a.agent.get('/api/auth/me')).status).toBe(401);
  });
});

describe('照片', () => {
  it('只允许本人读取，拒绝伪装图片，引用中的照片不能删除', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const up = await a.agent.post('/api/photos').set(a.headers).attach('photos', await png(), { filename: 'a.png', contentType: 'image/png' });
    expect(up.status).toBe(201);
    const photo = up.body.data[0].id;
    const read = await a.agent.get(`/api/photos/${photo}`);
    expect(read.status).toBe(200);
    expect(read.headers['content-type']).toContain('image/webp');
    expect((await a.agent.get(`/api/photos/${photo}?size=thumb`)).status).toBe(200);
    expect((await a.agent.get(`/api/photos/${photo}?size=medium`)).status).toBe(200);
    const fake = await a.agent.post('/api/photos').set(a.headers).attach('photos', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(400);
    const b = await friend(app, a);
    expect((await b.agent.get(`/api/photos/${photo}`)).status).toBe(404);
    expect((await b.agent.post('/api/restaurants').set(b.headers).send({ name: '偷图', photos: [photo] })).status).toBe(404);
    await a.agent.post('/api/restaurants').set(a.headers).send({ name: '有图的店', photos: [photo] });
    expect((await a.agent.delete(`/api/photos/${photo}`).set(a.headers)).status).toBe(409);
  });
  it('公开分享照片在撤销后不可访问', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const photo = (await a.agent.post('/api/photos').set(a.headers).attach('photos', await png(), { filename: 'a.png', contentType: 'image/png' })).body.data[0].id;
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '店', photos: [photo] })).body.data;
    const s = (await a.agent.post('/api/shares').set(a.headers).send({ title: '图', restaurants: [r.id], period: { unit: 'forever' } })).body.data;
    expect(s.expiresAt).toBeNull();
    expect((await request(app).get(`/api/public/shares/${s.token}/photos/${photo}`)).status).toBe(200);
    expect((await request(app).get(`/api/public/shares/${s.token}/photos/${photo}?size=thumb`)).status).toBe(200);
    await a.agent.delete(`/api/shares/${s.id}`).set(a.headers);
    expect((await request(app).get(`/api/public/shares/${s.token}/photos/${photo}`)).status).toBe(410);
  });
});

describe('选店推荐', () => {
  it('按人物分开计算，不把一人的喜欢当成所有人喜欢，条件不被放宽', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0];
    const gf = (await a.agent.post('/api/people').set(a.headers).send({ name: '女朋友' })).body.data;
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '粥铺', address: '测试路 2 号', tags: ['清淡'], budget: 60 })).body.data;
    const fish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '鱼片粥', restaurantId: r.id })).body.data;
    const ear = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '凉拌木耳', restaurantId: r.id })).body.data;
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: fish.id, feeling: 'like', again: true });
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: gf.id, dishId: fish.id, feeling: 'like', again: true });
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: gf.id, dishId: ear.id, feeling: 'dislike', again: false });
    const found = (await a.agent.get(`/api/discover?tags=清淡&people=${me.id},${gf.id}`)).body.data.results[0];
    expect(found.mustOrder).toEqual(['鱼片粥']);
    expect(found.avoid[0]).toContain('女朋友不喜欢 凉拌木耳');
    expect(found.reasons[0]).toContain('都给过好评');
    expect((await a.agent.get('/api/discover?tags=辣')).body.data.results).toHaveLength(0);
    expect((await a.agent.get('/api/discover?budget=50')).body.data.results).toHaveLength(0);
    const other = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '另一家店', address: '测试路 8 号' })).body.data;
    const otherDish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '别的菜', restaurantId: other.id })).body.data;
    expect((await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: otherDish.id, feeling: 'like' })).status).toBe(400);
    const exp = await a.agent.get('/api/export');
    expect(exp.headers['content-disposition']).toContain('attachment');
    expect(JSON.parse(exp.text).restaurants).toHaveLength(2);
  });
  it('接受“良好”评价，并按正向计入推荐与分享', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0];
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '茶档', address: '测试路 3 号', tags: ['清淡'] })).body.data;
    const dish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '凤爪', restaurantId: r.id })).body.data;
    const opinion = await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: dish.id, feeling: 'good', again: null });
    expect(opinion.status).toBe(201);
    expect(opinion.body.data.feeling).toBe('good');
    const found = (await a.agent.get(`/api/discover?people=${me.id}`)).body.data.results.find((x: { restaurant: { id: string } }) => x.restaurant.id === r.id);
    expect(found).toBeTruthy();
    expect(found.mustOrder).toContain('凤爪');
    const share = (await a.agent.post('/api/shares').set(a.headers).send({ title: '推荐', restaurants: [r.id], period: { unit: 'day', count: 7 } })).body.data;
    const pub = await request(app).get(`/api/public/shares/${share.token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.data.restaurants[0].dishes[0].opinions[0].feeling).toBe('good');
  });
  it('标签选项不展示已废弃的重复项', async () => {
    const { app } = fixture();
    const a = await owner(app);
    await a.agent.post('/api/restaurants').set(a.headers).send({ name: '标签店', tags: ['清淡', '不辣', '油重'] });
    const groups = (await a.agent.get('/api/tag-options')).body.data as { category: string; names: string[] }[];
    const names = groups.flatMap(g => g.names);
    expect(names).toContain('清淡');
    expect(names).not.toContain('不辣');
    expect(names).not.toContain('油重');
    expect(groups.find(g => g.category === '场景')?.names).toEqual(['聚餐', '约会', '快餐', '宵夜', '外卖']);
  });
  it('自定义标签可删除，内置标签不能删除', async () => {
    const { app } = fixture();
    const a = await owner(app);
    expect((await a.agent.post('/api/tags').set(a.headers).send({ name: '宵夜救命' })).status).toBe(201);
    expect((await a.agent.post('/api/tags').set(a.headers).send({ name: '宵夜救命' })).status).toBe(409);
    const restaurant = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '标签删除店', tags: ['清淡', '宵夜救命'] })).body.data as { id: string };
    expect((await a.agent.get('/api/tag-options')).body.data.flatMap((g: { names: string[] }) => g.names)).toContain('宵夜救命');
    expect((await a.agent.delete(`/api/tags/${encodeURIComponent('宵夜救命')}`).set(a.headers)).status).toBe(200);
    expect((await a.agent.get('/api/tag-options')).body.data.flatMap((g: { names: string[] }) => g.names)).not.toContain('宵夜救命');
    expect((await a.agent.get(`/api/restaurants/${restaurant.id}`)).body.data.tags).toEqual(['清淡']);
    expect((await a.agent.delete('/api/tags/%E6%B8%85%E6%B7%A1').set(a.headers)).status).toBe(400);
  });
  it('人物按创建时间升序返回，店铺聚合数据保持一致', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0] as { id: string };
    const gf = (await a.agent.post('/api/people').set(a.headers).send({ name: '女朋友' })).body.data as { id: string };
    const colleague = (await a.agent.post('/api/people').set(a.headers).send({ name: '同事' })).body.data as { id: string };
    const expected = [me.id, gf.id, colleague.id];
    expect(((await a.agent.get('/api/people')).body.data as { id: string }[]).map(p => p.id)).toEqual(expected);

    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '排序测试店' })).body.data as { id: string };
    const overview = (await a.agent.get(`/api/restaurants/${r.id}/overview`)).body.data as { people: { id: string }[] };
    expect(overview.people.map(p => p.id)).toEqual(expected);
  });
  it('同一人同一菜品的直接评价更新原记录，不重复追加', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0] as { id: string };
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '直接评价店', address: '测试路 4 号' })).body.data as { id: string };
    const dish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '蒸饺', restaurantId: r.id })).body.data as { id: string };
    const first = await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: dish.id, feeling: 'like', again: null, note: '第一次' });
    expect(first.status).toBe(201);
    const second = await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: dish.id, version: first.body.data.version, feeling: 'dislike', again: false, note: '第二次' });
    expect(second.status).toBe(201);
    const stale = await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: dish.id, version: first.body.data.version, feeling: 'like', again: true, note: '旧版本' });
    expect(stale.status).toBe(409);
    expect(second.body.data.id).toBe(first.body.data.id);
    const all = (await a.agent.get('/api/opinions')).body.data as { id: string; dishId?: string; feeling: string; note: string }[];
    expect(all.filter(o => o.dishId === dish.id)).toHaveLength(1);
    expect(all.find(o => o.id === first.body.data.id)).toMatchObject({ feeling: 'dislike', note: '第二次' });
  });
  it('归档店铺可彻底删除并级联清理，未归档不能直接删', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0] as { id: string };
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '待删除店', address: '测试路 5 号' })).body.data as { id: string };
    const dish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '蒸饺', restaurantId: r.id })).body.data as { id: string };
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: dish.id, feeling: 'like', note: '好吃' });
    const share = await a.agent.post('/api/shares').set(a.headers).send({ title: '删除前分享', restaurants: [r.id], period: { unit: 'day', count: 7 } });
    expect(share.status).toBe(201);

    expect((await a.agent.delete(`/api/restaurants/${r.id}/permanent`).set(a.headers)).status).toBe(409);
    expect((await a.agent.delete(`/api/restaurants/${r.id}`).set(a.headers)).body.data.archived).toBe(true);
    expect((await a.agent.delete(`/api/restaurants/${r.id}/permanent`).set(a.headers)).status).toBe(200);

    expect((await a.agent.get(`/api/restaurants/${r.id}`)).status).toBe(404);
    expect((await a.agent.get(`/api/dishes?restaurantId=${r.id}`)).body.data).toHaveLength(0);
    expect((await a.agent.get(`/api/opinions?restaurantId=${r.id}`)).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/public/shares/${share.body.data.token}`)).status).toBe(410);
  });
  it('隐藏人物可彻底删除并只清理 TA 的评价，未隐藏不能直接删', async () => {
    const { app } = fixture();
    const a = await owner(app);
    const me = (await a.agent.get('/api/people')).body.data[0] as { id: string };
    const gf = (await a.agent.post('/api/people').set(a.headers).send({ name: '女朋友' })).body.data as { id: string };
    const r = (await a.agent.post('/api/restaurants').set(a.headers).send({ name: '人物删除店', address: '测试路 6 号' })).body.data as { id: string };
    const dish = (await a.agent.post('/api/dishes').set(a.headers).send({ name: '锅贴', restaurantId: r.id })).body.data as { id: string };
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: me.id, dishId: dish.id, feeling: 'like', note: '好吃' });
    await a.agent.post('/api/opinions').set(a.headers).send({ restaurantId: r.id, personId: gf.id, dishId: dish.id, feeling: 'good', note: '还行' });

    expect((await a.agent.delete(`/api/people/${me.id}/permanent`).set(a.headers)).status).toBe(409);
    expect((await a.agent.delete(`/api/people/${me.id}`).set(a.headers)).body.data.archived).toBe(true);
    expect((await a.agent.delete(`/api/people/${me.id}/permanent`).set(a.headers)).status).toBe(200);

    expect(((await a.agent.get('/api/people?archived=include')).body.data as { id: string }[]).map(p => p.id)).not.toContain(me.id);
    const left = (await a.agent.get(`/api/opinions?restaurantId=${r.id}`)).body.data as { personId: string }[];
    expect(left.map(o => o.personId)).toEqual([gf.id]);
    expect((await a.agent.get(`/api/restaurants/${r.id}`)).status).toBe(200);
  });
});
