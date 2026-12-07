import { Router, type Request } from 'express';
import { randomUUID, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { brandNameKey, normalizeBrandName } from '../shared/brands.js';
import { schemas, type Resource } from '../shared/contracts.js';
import { normalizeDishName } from '../shared/dishReferences.js';
import { brandKeyOf, deleteBrandIfUnused, dishBrandId, ensureBrand, listBrands } from './brands.js';
import type { FoodDB } from './database.js';
import { fail } from './errors.js';

type Row = { id: string; version: number; created_at: string; updated_at: string; data: string };
// 记录字段由 Zod schema 在写入时校验，读取时以宽松结构返回给业务逻辑。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Rec = { id: string; version: number; createdAt: string; updatedAt: string } & Record<string, any>;

export const resources = Object.keys(schemas) as Resource[];
const labels: Record<Resource, string> = { people: '人物', restaurants: '店铺', dishes: '菜品', opinions: '点评', tags: '标签' };
const COLS = 'id,version,created_at,updated_at,data';

export function createStore(db: FoodDB) {
  const toRec = (r: Row): Rec => ({ ...JSON.parse(r.data), id: r.id, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at });
  const all = (t: Resource, owner: string): Rec[] =>
    (db.prepare(`SELECT ${COLS} FROM ${t} WHERE owner_id=? ORDER BY updated_at DESC`).all(owner) as Row[]).map(toRec);
  const allPeople = (owner: string): Rec[] =>
    (db.prepare(`SELECT ${COLS} FROM people WHERE owner_id=? ORDER BY COALESCE(json_extract(data,'$.position'), 1000000000) ASC, created_at ASC, rowid ASC`).all(owner) as Row[]).map(toRec);
  const get = (t: Resource, owner: string, id: string): Rec | undefined => {
    const r = db.prepare(`SELECT ${COLS} FROM ${t} WHERE owner_id=? AND id=?`).get(owner, id) as Row | undefined;
    return r ? toRec(r) : undefined;
  };
  const need = (t: Resource, owner: string, id: string): Rec => get(t, owner, id) ?? fail(404, 'NOT_FOUND', `${labels[t]}不存在或无权访问`);
  const insert = (t: Resource, owner: string, data: object): Rec => {
    const id = randomUUID(), now = new Date().toISOString();
    db.prepare(`INSERT INTO ${t} (id,owner_id,version,created_at,updated_at,data) VALUES (?,?,?,?,?,?)`).run(id, owner, 1, now, now, JSON.stringify(data));
    return need(t, owner, id);
  };
  const update = (t: Resource, owner: string, id: string, version: number, data: object): Rec => {
    const r = db.prepare(`UPDATE ${t} SET data=?, version=version+1, updated_at=? WHERE owner_id=? AND id=? AND version=?`)
      .run(JSON.stringify(data), new Date().toISOString(), owner, id, version);
    if (!r.changes) { need(t, owner, id); fail(409, 'VERSION_CONFLICT', '这条记录已在其他设备修改，请查看最新内容后再保存'); }
    return need(t, owner, id);
  };
  const remove = (t: Resource, owner: string, id: string) => { db.prepare(`DELETE FROM ${t} WHERE owner_id=? AND id=?`).run(owner, id); };
  const photo = (owner: string, id: string) => {
    if (!db.prepare('SELECT id FROM attachments WHERE owner_id=? AND id=?').get(owner, id)) fail(404, 'NOT_FOUND', '照片不存在或无权访问');
  };
  return { db, all, allPeople, get, need, insert, update, remove, photo };
}
export type Store = ReturnType<typeof createStore>;

/** 地图 POI 去重：同一家腾讯地点只收录一次。草稿提交前用它提前发现冲突，避免静默挂到已有店铺。 */
export const findRestaurantByPoi = (s: Store, owner: string, providerId: string) =>
  s.all('restaurants', owner).find(r => r.location?.source === 'tencent' && r.location.providerId === providerId);

/** 同一个人对同一目标（店铺整体或某道菜）只有一条评价。 */
export const findOpinionTarget = (s: Store, owner: string, target: { personId: string; dishId?: string; restaurantId: string }) =>
  s.all('opinions', owner).find(o => o.personId === target.personId && (target.dishId ? o.dishId === target.dishId : (!o.dishId && o.restaurantId === target.restaurantId)));

/** 写入前的引用与归属校验；普通接口与草稿提交共用一份实现。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checkResource(s: Store, t: Resource, owner: string, d: any) {
  for (const p of d.photos ?? []) s.photo(owner, p);
  if (t === 'restaurants' && d.menuQr) s.photo(owner, d.menuQr);
  if (t === 'dishes') {
    if (!str(d.brandId)) fail(400, 'DISH_BRAND', '菜品品牌缺失');
    for (const origin of [d.origin, ...(d.origin?.evidence ?? [])]) if (origin?.photoId) s.photo(owner, origin.photoId);
  }
  if (t === 'opinions') {
    const restaurant = s.need('restaurants', owner, d.restaurantId);
    s.need('people', owner, d.personId);
    if (d.dishId && dishBrandId(s.need('dishes', owner, d.dishId)) !== brandKeyOf(restaurant)) fail(400, 'DISH_RESTAURANT', '菜品不属于这个品牌');
  }
}

/**
 * 写入一条记录：品牌处理、POI 去重、同名同规格菜品复用、评价唯一约束都在这里。
 * 普通接口与草稿提交共用，保证两条入口的行为不会漂移。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createResource(s: Store, t: Resource, owner: string, d: any, clientVersion?: number): Rec {
  if (t === 'restaurants') {
    const name = normalizeBrandName(str(d.brandName));
    if (name) {
      const brand = ensureBrand(s.db, owner, name);
      d.brandId = brand.id; d.brandName = brand.name;
    } else {
      d.brandId = ''; d.brandName = '';
    }
  }
  if (t === 'dishes') {
    const restaurant = s.need('restaurants', owner, d.restaurantId);
    d.brandId = brandKeyOf(restaurant);
  }
  checkResource(s, t, owner, d);
  if (t === 'restaurants' && d.location?.source === 'tencent') {
    const existing = findRestaurantByPoi(s, owner, d.location.providerId);
    if (existing) return existing;
  }
  if (t === 'dishes') {
    const existing = s.all('dishes', owner).find(x => !x.archived && dishBrandId(x) === d.brandId && normalizeDishName(x.name) === normalizeDishName(d.name) && normalizeDishName(x.variant ?? '') === normalizeDishName(d.variant ?? ''));
    if (existing) return existing;
  }
  if (t === 'tags' && s.all('tags', owner).some(x => x.name === d.name)) fail(409, 'DUPLICATE', '这个标签已经存在');
  const findOpinion = () => findOpinionTarget(s, owner, d);
  const updatedOpinion = (existing: Rec) => ({ ...d, restaurantId: existing.restaurantId, dishId: existing.dishId });
  if (t === 'opinions') {
    const existing = findOpinion();
    if (existing) {
      if (clientVersion !== undefined && clientVersion !== existing.version) fail(409, 'VERSION_CONFLICT', '这条评价已在其他设备修改，请重新打开后再保存');
      return s.update('opinions', owner, existing.id, existing.version, updatedOpinion(existing));
    }
  }
  try {
    return s.insert(t, owner, d);
  } catch (error) {
    const unique = (error as { code?: string; message?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/.test((error as Error).message ?? '');
    if (t === 'tags' && unique) fail(409, 'DUPLICATE', '这个标签已经存在');
    if (t === 'opinions' && unique) {
      const existing = findOpinion();
      if (existing) {
        if (clientVersion !== undefined && clientVersion !== existing.version) fail(409, 'VERSION_CONFLICT', '这条评价已在其他设备修改，请重新打开后再保存');
        return s.update('opinions', owner, existing.id, existing.version, updatedOpinion(existing));
      }
    }
    throw error;
  }
}

export const plain = (r: Rec) => {
  const { id: _id, version: _version, createdAt: _created, updatedAt: _updated, ...rest } = r;
  return rest;
};
export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const list = (v: unknown) => str(v).split(',').map(s => s.trim()).filter(Boolean);
const digest = (v: string) => createHash('sha256').update(v).digest('hex');

export function libraryRouter(db: FoodDB, dataDir: string) {
  const s = createStore(db);
  const router = Router();
  const me = (req: Request) => req.identity!.ownerId;

  const sameDish = (a: Rec, b: Rec) =>
    normalizeDishName(a.name) === normalizeDishName(b.name) &&
    normalizeDishName(a.variant ?? '') === normalizeDishName(b.variant ?? '');
  const brandOf = (restaurant: Rec) => brandKeyOf(restaurant);
  const brandOfDish = (dish: Rec) => dishBrandId(dish);

  function backupBrandMerge(owner: string, restaurantId: string, fromKey: string, target: { id: string; name: string }, dishes: Rec[], opinions: Rec[]) {
    if (!dishes.length && !opinions.length) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    writeFileSync(join(dataDir, `brand-merge-backup-${stamp}-${randomUUID().slice(0, 8)}.json`), JSON.stringify({
      at: new Date().toISOString(), restaurantId, fromBrandKey: fromKey, targetBrand: target, dishes, opinions
    }, null, 2), { mode: 0o600 });
  }

  function mergeDishesIntoBrand(owner: string, fromKey: string, target: { id: string; name: string }, restaurantId: string) {
    const affectedDishes = s.all('dishes', owner).filter(d => brandOfDish(d) === fromKey);
    const affectedIds = new Set(affectedDishes.map(d => d.id));
    const affectedOpinions = s.all('opinions', owner).filter(o => o.dishId && affectedIds.has(o.dishId));
    backupBrandMerge(owner, restaurantId, fromKey, target, affectedDishes, affectedOpinions);
    for (const dish of affectedDishes) {
      const current = s.need('dishes', owner, dish.id);
      const match = s.all('dishes', owner).find(x => x.id !== current.id && brandOfDish(x) === target.id && sameDish(x, current) && (!x.archived || current.archived));
      if (!match) {
        s.update('dishes', owner, current.id, current.version, { ...plain(current), brandId: target.id });
        continue;
      }
      const targetDish = s.need('dishes', owner, match.id);
      s.update('dishes', owner, targetDish.id, targetDish.version, {
        ...plain(targetDish),
        photos: [...new Set([...(targetDish.photos ?? []), ...(current.photos ?? [])])],
        tags: [...new Set([...(targetDish.tags ?? []), ...(current.tags ?? [])])],
        note: str(targetDish.note) || str(current.note),
        origin: targetDish.origin ?? current.origin ?? null
      });
      for (const opinion of affectedOpinions.filter(o => o.dishId === current.id)) {
        const fresh = s.need('opinions', owner, opinion.id);
        const duplicate = s.all('opinions', owner).find(o => o.id !== fresh.id && o.dishId === targetDish.id && o.personId === fresh.personId);
        if (!duplicate) {
          s.update('opinions', owner, fresh.id, fresh.version, { ...plain(fresh), dishId: targetDish.id });
          continue;
        }
        if (fresh.updatedAt > duplicate.updatedAt) {
          const currentDuplicate = s.need('opinions', owner, duplicate.id);
          s.update('opinions', owner, currentDuplicate.id, currentDuplicate.version, {
            ...plain(currentDuplicate),
            feeling: fresh.feeling,
            again: fresh.again,
            note: str(fresh.note) || str(currentDuplicate.note)
          });
        }
        s.remove('opinions', owner, fresh.id);
      }
      s.remove('dishes', owner, current.id);
    }
  }

  function resolveRestaurantBrand(owner: string, existing: Rec | undefined, merged: Record<string, unknown>): { brandId: string; brandName: string } {
    const requestedName = normalizeBrandName(str(merged.brandName));
    const currentName = existing ? normalizeBrandName(str(existing.brandName)) : '';
    const currentKey = existing ? brandOf(existing) : '';
    const currentIsReal = !!(existing && str(existing.brandId));
    if (existing && brandNameKey(requestedName) === brandNameKey(currentName) && (!requestedName || str(existing.brandId))) {
      return { brandId: str(existing.brandId), brandName: str(existing.brandName) };
    }
    if (!requestedName) {
      if (existing && currentIsReal) {
        const shared = s.all('restaurants', owner).filter(r => r.id !== existing.id && brandOf(r) === currentKey);
        if (shared.length) fail(409, 'BRAND_SHARED', `这家店已属于品牌「${currentName}」，还有 ${shared.length} 家分店；不能单独解除品牌`);
        for (const dish of s.all('dishes', owner).filter(d => brandOfDish(d) === currentKey)) {
          const fresh = s.need('dishes', owner, dish.id);
          s.update('dishes', owner, fresh.id, fresh.version, { ...plain(fresh), brandId: existing.id });
        }
        deleteBrandIfUnused(db, owner, currentKey, existing.id);
      }
      return { brandId: '', brandName: '' };
    }
    const target = ensureBrand(db, owner, requestedName);
    if (existing && target.id === currentKey) return { brandId: target.id, brandName: target.name };
    if (existing && currentIsReal) {
      const shared = s.all('restaurants', owner).filter(r => r.id !== existing.id && brandOf(r) === currentKey);
      if (shared.length) fail(409, 'BRAND_SHARED', `这家店已属于品牌「${currentName}」，还有 ${shared.length} 家分店；暂不能单独换品牌`);
    }
    if (existing) {
      mergeDishesIntoBrand(owner, currentKey, target, existing.id);
      deleteBrandIfUnused(db, owner, currentKey, existing.id);
    }
    return { brandId: target.id, brandName: target.name };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const check = (t: Resource, owner: string, d: any) => checkResource(s, t, owner, d);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const create = (t: Resource, owner: string, d: any, clientVersion?: number) => createResource(s, t, owner, d, clientVersion);

  router.get('/restaurants/:id/overview', (req, res) => {
    const owner = me(req);
    const restaurant = s.need('restaurants', owner, req.params.id);
    const key = brandOf(restaurant);
    const dishes = s.all('dishes', owner).filter(d => brandOfDish(d) === key);
    const dishIds = new Set(dishes.map(d => d.id));
    res.json({
      data: {
        restaurant,
        dishes,
        opinions: s.all('opinions', owner).filter(o => o.dishId ? dishIds.has(o.dishId) : o.restaurantId === restaurant.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        people: s.allPeople(owner)
      }
    });
  });

  router.post('/people/reorder', (req, res) => {
    const owner = me(req);
    const { order } = z.object({ order: z.array(z.string().min(1).max(100)).max(200) }).parse(req.body);
    const people = s.allPeople(owner);
    const ids = new Set(people.map(p => p.id as string));
    if (order.length !== people.length || new Set(order).size !== order.length || order.some(id => !ids.has(id))) fail(400, 'VALIDATION', '排序列表与现有人物不一致，请刷新后重试');
    db.transaction(() => {
      order.forEach((id, index) => {
        const person = people.find(p => p.id === id)!;
        s.update('people', owner, id, person.version, { ...plain(person), position: index });
      });
    })();
    res.json({ data: { ok: true } });
  });

  router.post('/tags/merge', (req, res) => {
    const owner = me(req);
    const { from, to } = z.object({ from: z.string().trim().min(1).max(40), to: z.string().trim().min(1).max(40) }).parse(req.body);
    if (from === to) fail(400, 'VALIDATION', '请选择两个不同的标签');
    let changed = 0;
    db.transaction(() => {
      for (const t of ['restaurants', 'dishes'] as const) for (const r of s.all(t, owner)) {
        if (!(r.tags ?? []).includes(from)) continue;
        const tags = [...new Set((r.tags as string[]).map(x => (x === from ? to : x)))];
        s.update(t, owner, r.id, r.version, { ...plain(r), tags }); changed++;
      }
      for (const tag of s.all('tags', owner)) if (tag.name === from) s.remove('tags', owner, tag.id);
      if (!s.all('tags', owner).some(x => x.name === to)) s.insert('tags', owner, { name: to, category: '自定义' });
    })();
    res.json({ data: { changed } });
  });

  router.get('/brands', (req, res) => {
    const owner = me(req);
    const restaurants = s.all('restaurants', owner), dishes = s.all('dishes', owner);
    res.json({
      data: listBrands(db, owner).map(brand => ({
        id: brand.id,
        name: brand.name,
        restaurantCount: restaurants.filter(r => brandOf(r) === brand.id).length,
        dishCount: dishes.filter(d => brandOfDish(d) === brand.id).length
      }))
    });
  });

  router.get('/:resource', (req, res, next) => {
    const t = req.params.resource as Resource;
    if (!resources.includes(t)) { next(); return; }
    const owner = me(req);
    const q = str(req.query.q).toLowerCase(), tag = str(req.query.tag), restaurantId = str(req.query.restaurantId);
    const includeArchived = req.query.archived === 'include';
    let rows = t === 'people' ? s.allPeople(owner) : s.all(t, owner);
    if (!includeArchived) rows = rows.filter(r => !r.archived);
    if (restaurantId) {
      if (t === 'dishes' || t === 'opinions') {
        const restaurant = s.get('restaurants', owner, restaurantId);
        if (!restaurant) rows = [];
        else {
          const key = brandOf(restaurant);
          if (t === 'dishes') rows = rows.filter(r => brandOfDish(r) === key);
          else {
            const dishIds = new Set(s.all('dishes', owner).filter(d => brandOfDish(d) === key).map(d => d.id));
            rows = rows.filter(o => o.dishId ? dishIds.has(o.dishId) : o.restaurantId === restaurant.id);
          }
        }
      } else rows = rows.filter(r => r.restaurantId === restaurantId);
    }
    if (tag) rows = rows.filter(r => (r.tags ?? []).includes(tag));
    if (q) rows = rows.filter(r => [r.name, r.brandName, r.note, r.address, r.variant, ...(r.tags ?? [])].some(v => typeof v === 'string' && v.toLowerCase().includes(q)));
    const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 1000), offset = Math.max(Number(req.query.offset) || 0, 0);
    res.json({ data: rows.slice(offset, offset + limit) });
  });

  router.get('/:resource/:id', (req, res, next) => {
    const t = req.params.resource as Resource;
    if (!resources.includes(t)) { next(); return; }
    const rec = s.need(t, me(req), req.params.id);
    res.json({ data: rec });
  });

  router.post('/:resource', (req, res, next) => {
    const t = req.params.resource as Resource;
    if (!resources.includes(t)) { next(); return; }
    const owner = me(req);
    const body = schemas[t].parse(req.body);
    const clientVersion = t === 'opinions' && typeof req.body.version === 'number' ? req.body.version : undefined;
    const key = req.get('Idempotency-Key');
    if (!key) { res.status(201).json({ data: db.transaction(() => create(t, owner, body, clientVersion))() }); return; }
    if (key.length < 8 || key.length > 100) fail(400, 'VALIDATION', '保存标识无效，请刷新页面后重试');
    const hash = digest(`${t}:${JSON.stringify(body)}`);
    const result = db.transaction(() => {
      const prev = db.prepare('SELECT digest,result FROM idempotency_keys WHERE owner_id=? AND key=?').get(owner, key) as { digest: string; result: string } | undefined;
      if (prev) {
        if (prev.digest !== hash) fail(409, 'IDEMPOTENCY', '上一次保存可能已经成功，内容随后又有变化。请先到记忆库确认，避免重复记录');
        const { resource, id } = JSON.parse(prev.result) as { resource: Resource; id: string };
        const rec = s.need(resource, owner, id);
        return { replay: true, rec };
      }
      const rec = create(t, owner, body, clientVersion);
      db.prepare('INSERT INTO idempotency_keys (owner_id,key,digest,result) VALUES (?,?,?,?)').run(owner, key, hash, JSON.stringify({ resource: t, id: rec.id }));
      return { replay: false, rec };
    })();
    res.status(result.replay ? 200 : 201).json({ data: result.rec });
  });

  router.put('/:resource/:id', (req, res, next) => {
    const t = req.params.resource as Resource;
    if (!resources.includes(t)) { next(); return; }
    const owner = me(req);
    const existing = s.need(t, owner, req.params.id);
    const version = z.number({ error: '缺少记录版本，请刷新后再保存' }).int().positive().parse(req.body?.version);
    const { version: _v, ...patch } = (req.body ?? {}) as Record<string, unknown>;
    const base: Record<string, unknown> = plain(existing);
    let merged: Record<string, unknown> = schemas[t].parse({ ...base, ...patch });
    const rec = db.transaction(() => {
      if (t === 'dishes') merged = { ...merged, brandId: brandOfDish(existing), restaurantId: existing.restaurantId };
      if (t === 'opinions') merged = { ...merged, restaurantId: existing.restaurantId, dishId: existing.dishId };
      if (t === 'restaurants') {
        const brand = resolveRestaurantBrand(owner, existing, merged);
        merged = { ...merged, ...brand };
      }
      check(t, owner, merged);
      if (t === 'restaurants') {
        const location = (merged as Record<string, unknown>).location as { source: string; providerId?: string } | null;
        if (location?.source === 'tencent' && s.all('restaurants', owner).some(r => r.id !== existing.id && r.location?.source === 'tencent' && r.location.providerId === location.providerId)) fail(409, 'POI_EXISTS', '这家地图店铺已在记忆库中，请直接选择已有店铺，不要覆盖原店历史');
      }
      return s.update(t, owner, existing.id, version, merged);
    })();
    res.json({ data: rec });
  });

  router.delete('/restaurants/:id/permanent', (req, res) => {
    const owner = me(req);
    const existing = s.need('restaurants', owner, req.params.id);
    if (!existing.archived) fail(409, 'ARCHIVE_FIRST', '请先归档这家店，再彻底删除');
    const key = brandOf(existing);
    db.transaction(() => {
      const others = s.all('restaurants', owner).filter(r => r.id !== existing.id && brandOf(r) === key);
      for (const o of s.all('opinions', owner)) if (!o.dishId && o.restaurantId === existing.id) s.remove('opinions', owner, o.id);
      if (!others.length) {
        const dishIds = new Set(s.all('dishes', owner).filter(d => brandOfDish(d) === key).map(d => d.id));
        for (const o of s.all('opinions', owner)) if (o.dishId && dishIds.has(o.dishId)) s.remove('opinions', owner, o.id);
        for (const d of s.all('dishes', owner)) if (brandOfDish(d) === key) s.remove('dishes', owner, d.id);
      }
      const shares = db.prepare('SELECT id, selection FROM shares WHERE owner_id=?').all(owner) as { id: string; selection: string }[];
      for (const share of shares) {
        const selection = JSON.parse(share.selection) as { restaurants?: string[] };
        if (selection.restaurants?.includes(existing.id)) db.prepare('UPDATE shares SET revoked=1 WHERE id=? AND owner_id=?').run(share.id, owner);
      }
      s.remove('restaurants', owner, existing.id);
      if (!others.length) deleteBrandIfUnused(db, owner, str(existing.brandId));
    })();
    res.json({ data: { ok: true } });
  });

  router.delete('/people/:id/permanent', (req, res) => {
    const owner = me(req);
    const existing = s.need('people', owner, req.params.id);
    if (!existing.archived) fail(409, 'ARCHIVE_FIRST', '请先隐藏这个人，再彻底删除');
    db.transaction(() => {
      /** 评价必须属于某个人，删人时一并删除 TA 的历史评价，避免留下找不到人的孤儿记录。 */
      for (const o of s.all('opinions', owner)) if (o.personId === existing.id) s.remove('opinions', owner, o.id);
      s.remove('people', owner, existing.id);
    })();
    res.json({ data: { ok: true } });
  });

  router.delete('/:resource/:id', (req, res, next) => {
    const t = req.params.resource as Resource;
    if (!resources.includes(t)) { next(); return; }
    const owner = me(req);
    const existing = s.need(t, owner, req.params.id);
    db.transaction(() => {
      if (t === 'opinions' || t === 'tags') s.remove(t, owner, existing.id);
      else s.update(t, owner, existing.id, existing.version, { ...plain(existing), archived: true });
    })();
    res.json({ data: { ok: true, archived: !['opinions', 'tags'].includes(t) } });
  });

  return router;
}
