import Database from 'better-sqlite3';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
export function openDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new Database(join(dataDir, 'wefood.sqlite'));
  db.pragma('foreign_keys = ON'); db.pragma('journal_mode = WAL'); db.pragma('busy_timeout = 5000');
  db.exec(readFileSync(new URL('./migrations/001-core.sql', import.meta.url), 'utf8'));
  migrateSceneTags(db);
  migrateMealMode(db);
  return db;
}
export type FoodDB = ReturnType<typeof openDatabase>;

const LEGACY_SCENE_TAGS = new Map([
  ['适合聚餐', '聚餐'],
  ['快手简餐', '快餐'],
  ['深夜', '宵夜'],
  ['适合外卖', '外卖']
]);
const SCENE_TAGS = new Set(['聚餐', '约会', '快餐', '宵夜', '外卖']);

function migrateSceneTags(db: FoodDB) {
  const run = db.transaction(() => {
    for (const table of ['restaurants', 'dishes'] as const) {
      const rows = db.prepare(`SELECT id, data FROM ${table}`).all() as { id: string; data: string }[];
      for (const row of rows) {
        const data = JSON.parse(row.data) as { tags?: string[] };
        if (!Array.isArray(data.tags)) continue;
        const current = data.tags;
        const mapped = current.map(tag => LEGACY_SCENE_TAGS.get(tag) ?? tag);
        const tags = [...new Set(table === 'dishes' ? mapped.filter(tag => !SCENE_TAGS.has(tag)) : mapped)];
        if (tags.length === current.length && tags.every((tag, index) => tag === current[index])) continue;
        db.prepare(`UPDATE ${table} SET data=? WHERE id=?`).run(JSON.stringify({ ...data, tags }), row.id);
      }
    }
    const tags = db.prepare('SELECT id, owner_id, data FROM tags').all() as { id: string; owner_id: string; data: string }[];
    const seen = new Map<string, Set<string>>();
    for (const row of tags) {
      const data = JSON.parse(row.data) as { name: string };
      const name = LEGACY_SCENE_TAGS.get(data.name) ?? data.name;
      const names = seen.get(row.owner_id) ?? new Set<string>();
      seen.set(row.owner_id, names);
      if (names.has(name)) { db.prepare('DELETE FROM tags WHERE id=?').run(row.id); continue; }
      names.add(name);
      if (name !== data.name) db.prepare('UPDATE tags SET data=? WHERE id=?').run(JSON.stringify({ ...data, name }), row.id);
    }
  });
  run();
}

function migrateMealMode(db: FoodDB) {
  const run = db.transaction(() => {
    const rows = db.prepare('SELECT id, data FROM meals').all() as { id: string; data: string }[];
    for (const row of rows) {
      const data = JSON.parse(row.data) as Record<string, unknown>;
      if (!('mode' in data)) continue;
      delete data.mode;
      db.prepare('UPDATE meals SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
    }
  });
  run();
}
