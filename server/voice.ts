import { Router, type Request } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FoodDB } from './database.js';
import { fail } from './errors.js';
import { createStore, createResource, findOpinionTarget, findRestaurantByPoi, str } from './library.js';
import { tagOptionGroups } from './insights.js';
import type { AiService } from './ai.js';
import { rankPlaces, type Place } from '../shared/geo.js';
import { normalizeDishName } from '../shared/dishReferences.js';
import { schemas } from '../shared/contracts.js';
import {
  commitSchema, draftSchema,
  type Extraction, type OpinionConflict, type PoiConflict, type VoiceDraft, type VoiceDraftData
} from '../shared/voiceDraft.js';

const DRAFT_RETENTION_MS = 30 * 86400_000;
/** 腾讯地点接口的关键词上限是 96 字节，一个汉字占 3 字节。 */
const MAX_KEYWORD_BYTES = 96;

type DraftRow = { id: string; owner_id: string; status: string; restaurant_id: string | null; created_at: string; updated_at: string; data: string };

/** 提交时与已有记录冲突：抛出它让事务回滚，再由路由转成 409 交给用户决定。 */
class DraftConflict extends Error {
  constructor(public kind: 'poi' | 'opinions', public detail: PoiConflict | OpinionConflict[]) { super('草稿与已有记录冲突'); }
}

const clipBytes = (value: string, bytes: number) => {
  let out = '';
  for (const ch of value) { if (Buffer.byteLength(out + ch) > bytes) break; out += ch; }
  return out;
};

/** 草稿只保留 30 天，避免长期堆积。 */
export function cleanupVoiceDrafts(db: FoodDB, now = Date.now()) {
  return db.prepare('DELETE FROM voice_drafts WHERE updated_at<?').run(new Date(now - DRAFT_RETENTION_MS).toISOString()).changes;
}

export function voiceRouter(options: { db: FoodDB; ai: AiService; suggest?: (keyword: string, owner: string) => Promise<Place[]> }) {
  const { db, ai } = options;
  const s = createStore(db);
  const router = Router();
  const me = (req: Request) => req.identity!.ownerId;
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => cb(null, /^audio\//i.test(file.mimetype))
  });

  const toDraft = (row: DraftRow): VoiceDraft => ({
    ...(JSON.parse(row.data) as VoiceDraftData),
    id: row.id,
    status: row.status === 'committed' ? 'committed' : 'ready',
    restaurantId: row.restaurant_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
  const needDraft = (owner: string, id: string): DraftRow =>
    (db.prepare('SELECT * FROM voice_drafts WHERE owner_id=? AND id=?').get(owner, id) as DraftRow | undefined) ?? fail(404, 'NOT_FOUND', '草稿不存在或无权访问');

  /** 已有店名和菜名既给识别当词表，也给抽取当上下文。 */
  const knownNames = (owner: string) => ({
    restaurants: s.all('restaurants', owner).slice(0, 60).map(r => str(r.name)).filter(Boolean),
    dishes: s.all('dishes', owner).slice(0, 120).map(d => str(d.name)).filter(Boolean)
  });

  const context = (owner: string) => ({
    people: s.allPeople(owner).filter(p => !p.archived).map(p => str(p.name)),
    tags: tagOptionGroups(s, owner).flatMap(g => g.names),
    ...knownNames(owner)
  });

  const buildDraft = (owner: string, transcript: string, extraction: Extraction): VoiceDraftData => {
    const people = s.allPeople(owner).filter(p => !p.archived);
    const allowed = new Set(tagOptionGroups(s, owner).flatMap(g => g.names));
    const warnings = [...extraction.warnings];
    const indexByName = new Map<string, number>();
    const dishes = extraction.dishes.map((dish, index) => {
      indexByName.set(normalizeDishName(dish.name), index);
      return { name: dish.name, variant: dish.variant, tags: dish.tags.filter(t => allowed.has(t)), note: dish.note };
    });
    const opinions = extraction.opinions.map(opinion => {
      const person = people.find(p => str(p.name) === opinion.personName);
      if (!person) warnings.push(`没有找到叫「${opinion.personName}」的人，请在草稿里选择评价人`);
      let dishIndex: number | null = null;
      if (opinion.dishName) {
        const found = indexByName.get(normalizeDishName(opinion.dishName));
        if (found === undefined) warnings.push(`「${opinion.dishName}」没对上任何菜品，这条评价已记为店铺整体评价`);
        else dishIndex = found;
      }
      return { personId: person ? (person.id as string) : '', personName: opinion.personName, dishIndex, feeling: opinion.feeling, again: opinion.again, note: opinion.note };
    });
    const r = extraction.restaurant;
    return {
      transcript,
      restaurant: {
        name: r.name, brandId: '', brandName: r.brandName, address: r.addressText, location: null,
        note: r.note, tags: r.tags.filter(t => allowed.has(t)), budget: r.budget, wantToVisit: r.wantToVisit,
        archived: false, photos: [], menuUrl: '', menuProgram: '', menuQr: null
      },
      placeCandidates: [],
      dishes,
      opinions,
      warnings: [...new Set(warnings)].slice(0, 10)
    };
  };

  const findCandidates = async (owner: string, name: string, addressText: string) => {
    const keyword = clipBytes([name, addressText].filter(Boolean).join(' ').trim(), MAX_KEYWORD_BYTES);
    if (!options.suggest || !keyword) return { candidates: [] as VoiceDraftData['placeCandidates'], failed: false };
    try {
      const places = await options.suggest(keyword, owner);
      return { candidates: rankPlaces(places, name).slice(0, 3).map(p => ({ name: p.name, address: p.address, location: p.location })), failed: false };
    } catch {
      /** 地图失败不影响草稿生成，只是没有坐标候选。 */
      return { candidates: [] as VoiceDraftData['placeCandidates'], failed: true };
    }
  };

  router.post('/transcribe', (req, res, next) => {
    upload.single('audio')(req, res, (error: unknown) => {
      if (error) {
        const tooBig = (error as { code?: string }).code === 'LIMIT_FILE_SIZE';
        res.status(tooBig ? 413 : 400).json({ error: { code: tooBig ? 'AUDIO_TOO_LARGE' : 'AUDIO_INVALID', message: tooBig ? '录音太长，请控制在 90 秒以内再试' : '只支持上传音频文件' } });
        return;
      }
      next();
    });
  }, async (req, res) => {
    const owner = me(req);
    const file = req.file;
    if (!file) fail(400, 'NO_AUDIO', '没有收到录音，请重新录制');
    const { restaurants, dishes } = knownNames(owner);
    const text = await ai.transcribe({ buffer: file.buffer, mime: file.mimetype, owner, vocabulary: [...restaurants, ...dishes] });
    res.json({ data: { text } });
  });

  router.post('/drafts', async (req, res) => {
    const owner = me(req);
    const { text } = z.object({ text: z.string().trim().min(1, '请先说一段话或输入文字').max(4000) }).parse(req.body);
    const extraction = await ai.extract({ text, owner, context: context(owner) });
    const data = buildDraft(owner, text, extraction);
    const { candidates, failed } = await findCandidates(owner, data.restaurant.name, extraction.restaurant.addressText);
    if (failed) data.warnings = [...data.warnings, '没能查到地图候选，可以稍后用「地图选店」手动标位置'].slice(0, 10);
    data.placeCandidates = candidates;
    const id = randomUUID(), now = new Date().toISOString();
    db.prepare('INSERT INTO voice_drafts (id,owner_id,status,restaurant_id,created_at,updated_at,data) VALUES (?,?,?,?,?,?,?)')
      .run(id, owner, 'ready', null, now, now, JSON.stringify(data));
    res.status(201).json({ data: { ...data, id, status: 'ready', restaurantId: null, createdAt: now, updatedAt: now } satisfies VoiceDraft });
  });

  router.get('/drafts', (req, res) => {
    const rows = db.prepare("SELECT * FROM voice_drafts WHERE owner_id=? AND status='ready' ORDER BY updated_at DESC LIMIT 50").all(me(req)) as DraftRow[];
    res.json({ data: rows.map(toDraft) });
  });

  router.get('/drafts/:id', (req, res) => { res.json({ data: toDraft(needDraft(me(req), req.params.id)) }); });

  router.put('/drafts/:id', (req, res) => {
    const owner = me(req);
    const row = needDraft(owner, req.params.id);
    if (row.status !== 'ready') fail(409, 'DRAFT_COMMITTED', '这份草稿已经保存过了');
    const data = draftSchema.parse(req.body);
    const now = new Date().toISOString();
    db.prepare('UPDATE voice_drafts SET data=?, updated_at=? WHERE id=? AND owner_id=?').run(JSON.stringify(data), now, row.id, owner);
    res.json({ data: { ...data, id: row.id, status: 'ready', restaurantId: null, createdAt: row.created_at, updatedAt: now } satisfies VoiceDraft });
  });

  router.delete('/drafts/:id', (req, res) => {
    const owner = me(req);
    needDraft(owner, req.params.id);
    db.prepare('DELETE FROM voice_drafts WHERE id=? AND owner_id=?').run(req.params.id, owner);
    res.json({ data: { ok: true } });
  });

  /**
   * 一次事务写入店铺、菜品和评价。
   * 两处「静默」行为必须提前拦下：同 POI 的店铺会被直接复用、同一人同目标的评价会被直接覆盖。
   */
  router.post('/drafts/:id/commit', (req, res) => {
    const owner = me(req);
    const input = commitSchema.parse(req.body);
    const row = needDraft(owner, req.params.id);
    if (row.status !== 'ready') fail(409, 'DRAFT_COMMITTED', '这份草稿已经保存过了');
    const stored = JSON.parse(row.data) as VoiceDraftData;
    try {
      const result = db.transaction(() => {
        const fresh = db.prepare('SELECT status FROM voice_drafts WHERE id=? AND owner_id=?').get(row.id, owner) as { status: string };
        if (fresh.status !== 'ready') fail(409, 'DRAFT_COMMITTED', '这份草稿已经保存过了');
        const poi = input.restaurant.location?.source === 'tencent' ? input.restaurant.location.providerId : undefined;
        if (poi) {
          const existing = findRestaurantByPoi(s, owner, poi);
          if (existing) throw new DraftConflict('poi', { id: existing.id as string, name: str(existing.name), address: str(existing.address) });
        }
        const restaurant = createResource(s, 'restaurants', owner, schemas.restaurants.parse({ ...input.restaurant, archived: false }));
        const dishIds = input.dishes.map(dish => createResource(s, 'dishes', owner, schemas.dishes.parse({
          ...dish, restaurantId: restaurant.id, photos: [], origin: null, archived: false
        })).id as string);
        const conflicts: OpinionConflict[] = [], skipped: { personName: string; dishName: string }[] = [];
        let created = 0;
        for (const opinion of input.opinions) {
          if (!opinion.personId) fail(400, 'OPINION_PERSON', '还有评价没选评价人，请先选择');
          const dishId = opinion.dishIndex === null ? undefined : dishIds[opinion.dishIndex];
          if (opinion.dishIndex !== null && !dishId) fail(400, 'OPINION_DISH', '有评价指向的菜品不存在，请重新检查');
          if (opinion.feeling === null && opinion.again === null && !opinion.note.trim()) continue;
          const target = { restaurantId: restaurant.id as string, personId: opinion.personId, ...(dishId ? { dishId } : {}) };
          const label = {
            personName: opinion.personName || str(s.need('people', owner, opinion.personId).name),
            dishName: opinion.dishIndex === null ? '店铺整体' : input.dishes[opinion.dishIndex].name
          };
          const existing = findOpinionTarget(s, owner, target);
          if (existing && !input.opinionPolicy) {
            conflicts.push({ ...label, feeling: existing.feeling ?? null, again: existing.again ?? null, note: str(existing.note) });
            continue;
          }
          if (existing && input.opinionPolicy === 'skip') { skipped.push(label); continue; }
          createResource(s, 'opinions', owner, schemas.opinions.parse({ ...target, feeling: opinion.feeling, again: opinion.again, note: opinion.note.trim() }));
          created++;
        }
        if (conflicts.length) throw new DraftConflict('opinions', conflicts);
        const now = new Date().toISOString();
        const saved: VoiceDraftData = { ...stored, restaurant: input.restaurant, dishes: input.dishes, opinions: input.opinions };
        db.prepare('UPDATE voice_drafts SET status=?, restaurant_id=?, updated_at=?, data=? WHERE id=? AND owner_id=?')
          .run('committed', restaurant.id, now, JSON.stringify(saved), row.id, owner);
        return { restaurantId: restaurant.id as string, dishes: dishIds.length, opinions: created, skipped };
      })();
      res.json({ data: result });
    } catch (error) {
      if (error instanceof DraftConflict) {
        res.status(409).json({
          error: {
            code: error.kind === 'poi' ? 'POI_EXISTS' : 'OPINION_EXISTS',
            message: error.kind === 'poi' ? '这家地图店铺已经在记忆库里了' : '有人已经评价过其中一项',
            detail: error.detail
          }
        });
        return;
      }
      throw error;
    }
  });

  return router;
}
