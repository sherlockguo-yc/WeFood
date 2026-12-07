import { Router } from 'express';
import { listBrands, brandKeyOf, dishBrandId } from './brands.js';
import type { FoodDB } from './database.js';
import { fail } from './errors.js';
import { createStore, list, plain, str, type Rec, type Store } from './library.js';

export const DEFAULT_TAGS: Record<string, string[]> = {
  口味: ['清淡', '重口', '辣', '酸甜'],
  场景: ['聚餐', '约会', '快餐', '宵夜', '外卖']
};
const RETIRED_TAGS = new Set(['不辣', '油重', '适合聚餐', '快手简餐', '深夜', '适合外卖']);

const score = (o: Rec) => (o.feeling === 'like' ? 2 : o.feeling === 'good' ? 1 : o.feeling === 'dislike' ? -3 : 0) + (o.again === true ? 2 : o.again === false ? -3 : 0);
const positive = (o: Rec) => o.feeling === 'like' || o.feeling === 'good' || o.again === true;
const negative = (o: Rec) => o.feeling === 'dislike' || o.again === false;

/** 可选标签：内置标签 + 账号里已经用过的自定义标签。草稿抽取也用它约束模型不要造新标签。 */
export function tagOptionGroups(s: Store, owner: string) {
  const known = new Set(Object.values(DEFAULT_TAGS).flat());
  const custom = new Set<string>();
  for (const t of s.all('tags', owner)) if (!known.has(t.name) && !RETIRED_TAGS.has(t.name)) custom.add(t.name);
  for (const r of [...s.all('restaurants', owner), ...s.all('dishes', owner)]) for (const t of (r.tags ?? []) as string[]) if (!known.has(t) && !RETIRED_TAGS.has(t)) custom.add(t);
  return [...Object.entries(DEFAULT_TAGS).map(([category, names]) => ({ category, names })), { category: '我的标签', names: [...custom].sort((a, b) => a.localeCompare(b, 'zh-CN')) }];
}

export function insightsRouter(db: FoodDB) {
  const s = createStore(db);
  const router = Router();

  router.get('/tag-options', (req, res) => { res.json({ data: tagOptionGroups(s, req.identity!.ownerId) }); });

  router.delete('/tags/:name', (req, res) => {
    const owner = req.identity!.ownerId;
    const name = req.params.name;
    if (Object.values(DEFAULT_TAGS).flat().includes(name) || RETIRED_TAGS.has(name)) fail(400, 'BUILTIN_TAG', '内置标签不能删除');
    let changed = 0;
    db.transaction(() => {
      for (const t of ['restaurants', 'dishes'] as const) {
        for (const row of s.all(t, owner)) {
          const tags = (row.tags ?? []) as string[];
          if (!tags.includes(name)) continue;
          s.update(t, owner, row.id, row.version, { ...plain(row), tags: tags.filter(tag => tag !== name) });
          changed++;
        }
      }
      for (const tag of s.all('tags', owner)) if (tag.name === name) { s.remove('tags', owner, tag.id); changed++; }
    })();
    res.json({ data: { changed } });
  });

  router.get('/discover', (req, res) => {
    const owner = req.identity!.ownerId;
    const tags = list(req.query.tags), selected = list(req.query.people);
    const budgetText = str(req.query.budget).trim();
    const budget = budgetText ? Number(budgetText) : null;
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) fail(400, 'VALIDATION', '预算需要是非负数字');
    const wish = str(req.query.wish).trim();
    if (wish && wish !== 'want' && wish !== 'visited') fail(400, 'VALIDATION', '待探店筛选参数无效');
    const people = s.allPeople(owner);
    const name = (pid: string) => people.find(p => p.id === pid)?.name ?? '某人';
    const restaurants = s.all('restaurants', owner).filter(r => !r.archived);
    const dishes = s.all('dishes', owner).filter(d => !d.archived);
    const opinions = s.all('opinions', owner);
    const results = [];

    for (const r of restaurants) {
      const key = brandKeyOf(r);
      const rd = dishes.filter(d => dishBrandId(d) === key);
      const dishIds = new Set(rd.map(d => d.id));
      const ro = opinions.filter(o => o.dishId ? dishIds.has(o.dishId) : o.restaurantId === r.id);
      const reasons: string[] = [], warnings: string[] = [];
      let matches = true;
      for (const tag of tags) {
        if ((r.tags ?? []).includes(tag)) { reasons.push(`店铺标签「${tag}」`); continue; }
        const d = rd.find(x => (x.tags ?? []).includes(tag));
        if (!d) { matches = false; break; }
        reasons.push(`「${tag}」可点：${d.name}`);
      }
      if (!matches) continue;
      if (wish === 'want' && !r.wantToVisit) continue;
      if (wish === 'visited' && r.wantToVisit) continue;
      if (budget !== null) {
        if (typeof r.budget !== 'number' || r.budget > budget) continue;
        reasons.push(`人均约 ${r.budget} 元`);
      }

      const judges = selected.length ? selected : [...new Set(ro.map(o => o.personId as string))];
      const relevant = ro.filter(o => judges.includes(o.personId));
      let total = 0;
      const fans: string[] = [], unrated: string[] = [];
      for (const pid of judges) {
        const mine = relevant.filter(o => o.personId === pid);
        if (!mine.length) { unrated.push(name(pid)); continue; }
        const v = mine.reduce((sum, o) => sum + score(o) * (o.dishId ? 0.5 : 1), 0);
        total += v;
        if (mine.some(positive)) fans.push(name(pid));
      }
      if (fans.length) reasons.unshift(fans.length > 1 ? `${fans.join('、')}都给过好评` : `${fans[0]}给过好评`);
      if (unrated.length) warnings.push(`${unrated.join('、')}尚未评价`);

      const mustOrder = rd.filter(d => relevant.some(o => o.dishId === d.id && positive(o)) && !relevant.some(o => o.dishId === d.id && negative(o))).map(d => d.name as string).slice(0, 4);
      const avoid = rd.flatMap(d => {
        const bad = relevant.filter(o => o.dishId === d.id && negative(o));
        return bad.length ? [`${[...new Set(bad.map(o => name(o.personId)))].join('、')}不喜欢 ${d.name}`] : [];
      }).slice(0, 3);
      results.push({ restaurant: r, score: Math.round(total * 10) / 10, reasons, warnings, mustOrder, avoid, rated: relevant.length > 0 });
    }
    results.sort((a, b) => Number(b.rated) - Number(a.rated) || b.score - a.score || String(a.restaurant.name).localeCompare(String(b.restaurant.name), 'zh-CN'));
    res.json({ data: { results, libraryEmpty: restaurants.length === 0 } });
  });

  router.get('/export', (req, res) => {
    const owner = req.identity!.ownerId;
    const shares = (db.prepare('SELECT id,title,created_at createdAt,expires_at expiresAt,revoked FROM shares WHERE owner_id=?').all(owner));
    const payload = {
      format: 'wefood-export', version: 2, exportedAt: new Date().toISOString(), username: req.identity!.username,
      people: s.allPeople(owner), brands: listBrands(db, owner).map(brand => ({ id: brand.id, name: brand.name })),
      restaurants: s.all('restaurants', owner), dishes: s.all('dishes', owner),
      opinions: s.all('opinions', owner), tags: s.all('tags', owner), shares,
      note: '照片文件不包含在导出中；完整备份请按 README 备份 data 目录。'
    };
    res.set('Content-Disposition', `attachment; filename="wefood-${new Date().toISOString().slice(0, 10)}.json"`);
    res.type('application/json').send(JSON.stringify(payload, null, 2));
  });

  return router;
}
