import { Router } from 'express';
import { homeLocationSchema, type HomeLocation } from '../shared/geo.js';
import type { FoodDB } from './database.js';

/** 默认位置跟着账号走，换设备登录后仍然可用。 */
export function readHome(db: FoodDB, userId: string): HomeLocation | null {
  const row = db.prepare('SELECT home FROM user_settings WHERE user_id=?').get(userId) as { home: string | null } | undefined;
  if (!row?.home) return null;
  try {
    const parsed = homeLocationSchema.safeParse(JSON.parse(row.home));
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

export function preferencesRouter(db: FoodDB) {
  const router = Router();

  router.get('/settings/home', (req, res) => { res.json({ data: readHome(db, req.identity!.id) }); });

  router.put('/settings/home', (req, res) => {
    const home = homeLocationSchema.parse(req.body);
    db.prepare(`INSERT INTO user_settings (user_id,home,updated_at) VALUES (?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET home=excluded.home, updated_at=excluded.updated_at`)
      .run(req.identity!.id, JSON.stringify(home), new Date().toISOString());
    res.json({ data: home });
  });

  router.delete('/settings/home', (req, res) => {
    db.prepare('DELETE FROM user_settings WHERE user_id=?').run(req.identity!.id);
    res.json({ data: null });
  });

  return router;
}
