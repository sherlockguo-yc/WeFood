import { Router, type Request, type Response, type RequestHandler } from 'express';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { hash, compare } from 'bcryptjs';
import { z } from 'zod';
import type { FoodDB } from './database.js';
import { fail } from './errors.js';
import { readHome } from './preferences.js';
export type AuthOptions = { db: FoodDB; setupToken: string; origins: string[]; secureCookie: boolean };
export type Identity = { id: string; username: string; role: string; ownerId: string; sessionId: string; csrf: string };
declare global { namespace Express { interface Request { identity?: Identity } } }
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const cookie = (req: Request, name: string) => { const p = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`)); return p?.slice(name.length + 1); };
const equals = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const credentials = z.object({ username: z.string().trim().min(2).max(60).regex(/^[\p{L}\p{N}_-]+$/u, '用户名只能包含文字、数字、下划线和连字符'), password: z.string().min(10).max(72), device: z.string().trim().max(80).default('浏览器'), clientId: z.string().trim().max(100).optional() });
export function authSystem(options: AuthOptions) {
  const { db } = options;
  const attach: RequestHandler = (req, _res, next) => {
    const token = cookie(req, 'wefood_session');
    if (token) {
      const row = db.prepare('SELECT u.id,u.username,u.role,COALESCE(u.family_owner_id,u.id) ownerId,s.id sessionId,s.csrf FROM sessions s JOIN users u ON u.id=s.owner_id WHERE s.token_hash=? AND s.expires_at>?').get(digest(token), Date.now()) as Identity | undefined;
      if (row) { req.identity = row; const now = Date.now(); db.prepare('UPDATE sessions SET last_seen=? WHERE id=? AND last_seen<?').run(now, row.sessionId, now - 60_000); }
    }
    next();
  };
  const requireAuth: RequestHandler = (req, _res, next) => { if (!req.identity) fail(401, 'AUTH_REQUIRED', '请先登录'); next(); };
  const protect: RequestHandler = (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) { next(); return; }
    const origin = req.get('Origin');
    if (!origin || !options.origins.includes(origin)) fail(403, 'ORIGIN', '请求来源不受信任');
    const supplied = req.get('X-CSRF-Token') || '';
    const expected = req.identity?.csrf || cookie(req, 'wefood_handshake') || '';
    if (!expected || !equals(supplied, expected)) fail(403, 'CSRF', '页面已过期，请重新打开后再操作');
    next();
  };
  const router = Router();
  const attempts = new Map<string, { count: number; reset: number }>();
  const rateLimit: RequestHandler = (req, _res, next) => {
    const key = req.ip || 'local'; const now = Date.now();
    for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
    const v = attempts.get(key) || { count: 0, reset: now + 15 * 60_000 };
    if (++v.count > 30) fail(429, 'RATE_LIMIT', '尝试次数过多，请稍后再试');
    attempts.set(key, v); next();
  };
  function login(res: Response, user: { id: string; username: string; role: string }, device: string, clientId?: string) {
    if (clientId) db.prepare('DELETE FROM sessions WHERE owner_id=? AND client_id=?').run(user.id, clientId);
    const token = secret(), csrf = secret(), sessionId = randomUUID(), now = Date.now();
    db.prepare('INSERT INTO sessions (id,owner_id,token_hash,csrf,device,client_id,created_at,expires_at,last_seen) VALUES (?,?,?,?,?,?,?,?,?)').run(sessionId, user.id, digest(token), csrf, device, clientId || null, now, now + 30 * 86400_000, now);
    res.cookie('wefood_session', token, { httpOnly: true, secure: options.secureCookie, sameSite: 'strict', maxAge: 30 * 86400_000, path: '/' });
    return { user, csrf };
  }
  router.get('/status', (req, res) => {
    let csrf = req.identity?.csrf || cookie(req, 'wefood_handshake');
    if (!csrf) { csrf = secret(); res.cookie('wefood_handshake', csrf, { httpOnly: true, secure: options.secureCookie, sameSite: 'strict', maxAge: 3600_000, path: '/' }); }
    res.json({ data: { initialized: !!db.prepare('SELECT id FROM users LIMIT 1').get(), user: req.identity ? { id: req.identity.id, username: req.identity.username, role: req.identity.role } : null, csrf, home: req.identity ? readHome(db, req.identity.id) : null } });
  });
  router.post('/setup', rateLimit, async (req, res) => {
    const c = credentials.parse(req.body);
    if (!equals(String(req.body.setupToken || ''), options.setupToken)) fail(403, 'SETUP_TOKEN', '初始化令牌不正确，请查看本机启动终端');
    const password = await hash(c.password, 12);
    const user = db.transaction(() => {
      if (db.prepare('SELECT id FROM users LIMIT 1').get()) fail(409, 'INITIALIZED', '服务已初始化，请登录');
      const user = { id: randomUUID(), username: c.username, role: 'admin' };
      db.prepare('INSERT INTO users (id,username,password,role,family_owner_id) VALUES (?,?,?,?,?)').run(user.id, user.username, password, user.role, user.id);
      const now = new Date().toISOString();
      db.prepare('INSERT INTO people VALUES (?,?,?,?,?,?)').run(randomUUID(), user.id, 1, now, now, JSON.stringify({ name: '我', archived: false }));
      return user;
    })();
    res.status(201).json({ data: login(res, user, c.device, c.clientId) });
  });
  router.post('/login', rateLimit, async (req, res) => {
    const c = credentials.parse(req.body);
    const row = db.prepare('SELECT * FROM users WHERE username=?').get(c.username) as { id: string; username: string; role: string; password: string } | undefined;
    if (!row || !await compare(c.password, row.password)) fail(401, 'LOGIN_FAILED', '用户名或密码不正确');
    res.json({ data: login(res, { id: row.id, username: row.username, role: row.role }, c.device, c.clientId) });
  });
  router.post('/register', rateLimit, async (req, res) => {
    const c = credentials.parse(req.body);
    const tokenHash = digest(String(req.body.invite || ''));
    const familyTokenHash = digest(String(req.body.familyInvite || ''));
    const password = await hash(c.password, 12);
    const user = db.transaction(() => {
      const familyInvite = req.body.familyInvite ? db.prepare('SELECT family_owner_id familyOwnerId FROM family_invites WHERE hash=? AND expires_at>?').get(familyTokenHash, Date.now()) as { familyOwnerId: string } | undefined : undefined;
      const legacyInvite = !familyInvite && req.body.invite ? db.prepare('SELECT hash FROM invites WHERE hash=? AND expires_at>?').get(tokenHash, Date.now()) : undefined;
      if (familyInvite) {
        const user = { id: randomUUID(), username: c.username, role: 'user' };
        db.prepare('INSERT INTO users (id,username,password,role,family_owner_id) VALUES (?,?,?,?,?)').run(user.id, user.username, password, user.role, familyInvite.familyOwnerId);
        db.prepare('DELETE FROM family_invites WHERE hash=?').run(familyTokenHash);
        return user;
      }
      if (!legacyInvite) fail(403, 'INVITE_INVALID', '邀请已过期或被使用');
      const user = { id: randomUUID(), username: c.username, role: 'user' };
      db.prepare('INSERT INTO users (id,username,password,role,family_owner_id) VALUES (?,?,?,?,?)').run(user.id, user.username, password, user.role, user.id);
      db.prepare('DELETE FROM invites WHERE hash=?').run(tokenHash);
      const now = new Date().toISOString(); db.prepare('INSERT INTO people VALUES (?,?,?,?,?,?)').run(randomUUID(), user.id, 1, now, now, JSON.stringify({ name: '我', archived: false })); return user;
    })();
    res.status(201).json({ data: login(res, user, c.device, c.clientId) });
  });
  router.use(requireAuth);
  router.get('/me', (req, res) => res.json({ data: { user: { id: req.identity!.id, username: req.identity!.username, role: req.identity!.role }, csrf: req.identity!.csrf } }));
  router.post('/logout', (req, res) => { db.prepare('DELETE FROM sessions WHERE id=?').run(req.identity!.sessionId); res.clearCookie('wefood_session', { path: '/' }); res.json({ data: { ok: true } }); });
  router.get('/sessions', (req, res) => res.json({ data: (db.prepare('SELECT id,device,created_at createdAt,last_seen lastSeen FROM sessions WHERE owner_id=? AND expires_at>? ORDER BY last_seen DESC').all(req.identity!.id, Date.now()) as { id: string }[]).map(s => ({ ...s, current: s.id === req.identity!.sessionId })) }));
  router.delete('/sessions/:id', (req, res) => { db.prepare('DELETE FROM sessions WHERE id=? AND owner_id=?').run(req.params.id, req.identity!.id); res.json({ data: { ok: true } }); });
  router.post('/password', async (req, res) => {
    const input = z.object({ current: z.string().max(72), password: z.string().min(10).max(72) }).parse(req.body);
    const user = db.prepare('SELECT password FROM users WHERE id=?').get(req.identity!.id) as { password: string };
    if (!await compare(input.current, user.password)) fail(403, 'PASSWORD', '原密码不正确');
    const h = await hash(input.password, 12);
    db.transaction(() => { db.prepare('UPDATE users SET password=? WHERE id=?').run(h, req.identity!.id); db.prepare('DELETE FROM sessions WHERE owner_id=?').run(req.identity!.id); })();
    res.clearCookie('wefood_session', { path: '/' }); res.json({ data: { ok: true } });
  });
  router.get('/family', (req, res) => {
    const ownerId = req.identity!.ownerId;
    const rows = db.prepare('SELECT id,username,role FROM users WHERE id=? OR family_owner_id=? ORDER BY (id=?) DESC, username').all(ownerId, ownerId, ownerId) as { id: string; username: string; role: string }[];
    res.json({ data: { ownerId, members: rows.map(u => ({ ...u, isOwner: u.id === ownerId })) } });
  });
  router.post('/family-invites', (req, res) => {
    if (req.identity!.id !== req.identity!.ownerId) fail(403, 'FAMILY_OWNER', '仅家庭管理员可以邀请成员');
    const token = secret();
    db.prepare('INSERT INTO family_invites VALUES (?,?,?,?)').run(digest(token), req.identity!.id, req.identity!.ownerId, Date.now() + 7 * 86400_000);
    res.status(201).json({ data: { token } });
  });
  router.delete('/family/members/:id', (req, res) => {
    const ownerId = req.identity!.ownerId;
    if (req.identity!.id !== ownerId) fail(403, 'FAMILY_OWNER', '仅家庭管理员可以移除成员');
    if (req.params.id === ownerId) fail(400, 'FAMILY_OWNER', '不能移除家庭管理员');
    const member = db.prepare('SELECT id FROM users WHERE id=? AND family_owner_id=?').get(req.params.id, ownerId);
    if (!member) fail(404, 'NOT_FOUND', '家庭成员不存在');
    db.transaction(() => {
      db.prepare('UPDATE users SET family_owner_id=id WHERE id=? AND family_owner_id=?').run(req.params.id, ownerId);
      db.prepare('DELETE FROM sessions WHERE owner_id=?').run(req.params.id);
      if (!db.prepare('SELECT id FROM people WHERE owner_id=? LIMIT 1').get(req.params.id)) {
        const now = new Date().toISOString();
        db.prepare('INSERT INTO people VALUES (?,?,?,?,?,?)').run(randomUUID(), req.params.id, 1, now, now, JSON.stringify({ name: '我', archived: false }));
      }
    })();
    res.json({ data: { ok: true } });
  });

  router.post('/family/join', (req, res) => {
    const input = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
    const tokenHash = digest(input.token);
    const invite = db.prepare('SELECT family_owner_id familyOwnerId FROM family_invites WHERE hash=? AND expires_at>?').get(tokenHash, Date.now()) as { familyOwnerId: string } | undefined;
    if (!invite) fail(403, 'FAMILY_INVITE_INVALID', '家庭邀请已过期或被使用');
    const userId = req.identity!.id;
    const user = db.prepare('SELECT family_owner_id familyOwnerId FROM users WHERE id=?').get(userId) as { familyOwnerId: string | null } | undefined;
    const currentOwnerId = user?.familyOwnerId || userId;
    if (currentOwnerId === invite.familyOwnerId) fail(409, 'ALREADY_FAMILY', '你已经在这个家庭里了');
    if (userId === invite.familyOwnerId) fail(400, 'FAMILY_OWNER', '你是这个家庭的管理员，不需要加入');
    if (currentOwnerId !== userId) fail(409, 'OTHER_FAMILY', '当前账号已属于另一个家庭，不能重复加入');
    if (db.prepare('SELECT id FROM users WHERE family_owner_id=? AND id<>? LIMIT 1').get(userId, userId)) fail(409, 'HAS_MEMBERS', '当前账号已有家庭成员，不能直接加入其他家庭');
    const dataTables = ['restaurants', 'dishes', 'opinions', 'tags', 'shares', 'attachments'];
    if (dataTables.some(t => db.prepare(`SELECT 1 FROM ${t} WHERE owner_id=? LIMIT 1`).get(userId))) fail(409, 'HAS_DATA', '当前账号已有自己的数据，不能直接加入家庭；请使用新账号，或先导出并清理现有数据');
    db.transaction(() => {
      db.prepare('UPDATE users SET family_owner_id=? WHERE id=?').run(invite.familyOwnerId, userId);
      db.prepare('DELETE FROM family_invites WHERE hash=?').run(tokenHash);
    })();
    res.json({ data: { ok: true } });
  });

  router.post('/invites', (req, res) => { if (req.identity!.role !== 'admin') fail(403, 'ADMIN', '仅管理员可以创建邀请'); const token = secret(); db.prepare('INSERT INTO invites VALUES (?,?,?)').run(digest(token), req.identity!.id, Date.now() + 7 * 86400_000); res.status(201).json({ data: { token } }); });
  return { attach, protect, requireAuth, router };
}
