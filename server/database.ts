import Database from 'better-sqlite3';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export function openDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new Database(join(dataDir, 'wefood.sqlite'));
  db.pragma('foreign_keys = ON'); db.pragma('journal_mode = WAL'); db.pragma('busy_timeout = 5000');
  db.exec(readFileSync(new URL('./migrations/001-core.sql', import.meta.url), 'utf8'));
  migrate(db, dataDir);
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

function migrate(db: FoodDB, dataDir: string) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set((db.prepare('SELECT id FROM schema_migrations').all() as { id: string }[]).map(r => r.id));
  const run = (id: string, fn: () => void) => {
    if (applied.has(id)) return;
    db.transaction(() => {
      fn();
      db.prepare('INSERT INTO schema_migrations (id,applied_at) VALUES (?,?)').run(id, new Date().toISOString());
    })();
    applied.add(id);
  };
  run('002-session-client-id', () => migrateSessionClientId(db));
  run('003-scene-tags', () => migrateSceneTags(db));
  run('004-drop-meals', () => migrateDropMeals(db, dataDir));
  run('005-drop-restaurant-link', () => migrateDropRestaurantLink(db));
  run('006-unique-tag-names', () => migrateUniqueTagNames(db));
  run('007-family-members', () => migrateFamilyMembers(db));
  run('008-brand-sharing', () => migrateBrandSharing(db, dataDir));
  run('009-voice-drafts', () => migrateVoiceDrafts(db));
  run('010-user-settings', () => migrateUserSettings(db));
  run('011-drop-restaurant-budget', () => migrateDropRestaurantBudget(db, dataDir));
  run('012-drop-dish-variant-origin', () => migrateDropDishLegacyFields(db, dataDir));
  run('013-drop-map-usage', () => migrateDropMapUsage(db));
}

/** 人均不再记录：把历史数据里的 budget 键删掉，其余字段原样保留。删除前把金额备份到 data/。 */
function migrateDropRestaurantBudget(db: FoodDB, dataDir: string) {
  const rows = db.prepare('SELECT id, data FROM restaurants').all() as { id: string; data: string }[];
  const dropped: { id: string; name: string; budget: number | null }[] = [];
  for (const row of rows) {
    const data = JSON.parse(row.data) as { budget?: number | null; name?: string };
    if (!('budget' in data)) continue;
    dropped.push({ id: row.id, name: data.name ?? '', budget: data.budget ?? null });
    delete data.budget;
    db.prepare('UPDATE restaurants SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
  }
  if (!dropped.length) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(dataDir, `budget-backup-${stamp}.json`), JSON.stringify(dropped, null, 2), { mode: 0o600 });
}

/** 菜品的规格（variant）和菜名来源（origin）已废弃：清掉历史数据里的这两个键，删除前备份。 */
function migrateDropDishLegacyFields(db: FoodDB, dataDir: string) {
  const rows = db.prepare('SELECT id, data FROM dishes').all() as { id: string; data: string }[];
  const dropped: { id: string; name: string; variant?: unknown; origin?: unknown }[] = [];
  for (const row of rows) {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    if (!('variant' in data) && !('origin' in data)) continue;
    dropped.push({ id: row.id, name: String(data.name ?? ''), ...('variant' in data ? { variant: data.variant } : {}), ...('origin' in data ? { origin: data.origin } : {}) });
    delete data.variant;
    delete data.origin;
    db.prepare('UPDATE dishes SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
  }
  if (!dropped.length) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(dataDir, `dish-fields-backup-${stamp}.json`), JSON.stringify(dropped, null, 2), { mode: 0o600 });
}

/** 早期版本建的 map_usage 表已没有代码读写，直接删掉。 */
function migrateDropMapUsage(db: FoodDB) {
  db.exec('DROP TABLE IF EXISTS map_usage');
}

/** 账号级偏好（目前是默认位置），换设备登录后仍然可用。 */
function migrateUserSettings(db: FoodDB) {
  db.exec(`CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    home TEXT CHECK(home IS NULL OR json_valid(home)),
    updated_at TEXT NOT NULL
  )`);
}

/** 语音/文字草稿：转写文本和抽取结果存库，中断或换设备后可以接着改。 */
function migrateVoiceDrafts(db: FoodDB) {
  db.exec(`CREATE TABLE IF NOT EXISTS voice_drafts (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'ready',
    restaurant_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data))
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_voice_drafts_owner ON voice_drafts(owner_id, status, updated_at DESC)");
}

function migrateSessionClientId(db: FoodDB) {
  const cols = db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
  if (!cols.some(c => c.name === 'client_id')) db.exec('ALTER TABLE sessions ADD COLUMN client_id TEXT');
}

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

function migrateFamilyMembers(db: FoodDB) {
  const columns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  if (!columns.some(c => c.name === 'family_owner_id')) db.exec('ALTER TABLE users ADD COLUMN family_owner_id TEXT');
  db.prepare('UPDATE users SET family_owner_id=id WHERE family_owner_id IS NULL').run();
  db.exec('CREATE TABLE IF NOT EXISTS family_invites (hash TEXT PRIMARY KEY, created_by TEXT NOT NULL REFERENCES users(id), family_owner_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_family ON users(family_owner_id)');
}

function migrateUniqueTagNames(db: FoodDB) {
  db.exec("DELETE FROM tags WHERE rowid NOT IN (SELECT MIN(rowid) FROM tags GROUP BY owner_id, json_extract(data,'$.name'))");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_owner_name ON tags(owner_id, json_extract(data,'$.name'))");
}

function migrateDropRestaurantLink(db: FoodDB) {
  const rows = db.prepare('SELECT id, data FROM restaurants').all() as { id: string; data: string }[];
  for (const row of rows) {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    if (!('link' in data)) continue;
    delete data.link;
    db.prepare('UPDATE restaurants SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
  }
  const shares = db.prepare('SELECT id, snapshot FROM shares').all() as { id: string; snapshot: string }[];
  for (const share of shares) {
    const snapshot = JSON.parse(share.snapshot) as { restaurants?: Record<string, unknown>[] };
    let changed = false;
    for (const restaurant of snapshot.restaurants ?? []) {
      if (!('link' in restaurant)) continue;
      delete restaurant.link;
      changed = true;
    }
    if (changed) db.prepare('UPDATE shares SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot), share.id);
  }
}

function migrateDropMeals(db: FoodDB, dataDir: string) {
  const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meals'").get();
  if (exists) {
    const rows = db.prepare('SELECT id, version, created_at, updated_at, data FROM meals').all() as { id: string; version: number; created_at: string; updated_at: string; data: string }[];
    if (rows.length) {
      const backup = rows.map(r => ({ ...JSON.parse(r.data), id: r.id, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at }));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      writeFileSync(join(dataDir, `meals-backup-${stamp}.json`), JSON.stringify(backup, null, 2), { mode: 0o600 });
    }
  }
  db.transaction(() => {
    db.exec('DROP TABLE IF EXISTS meals; DROP TABLE IF EXISTS schema_version;');
    db.prepare("UPDATE opinions SET data=json_remove(data,'$.mealId') WHERE json_extract(data,'$.mealId') IS NOT NULL").run();
    db.prepare("DELETE FROM idempotency_keys WHERE json_extract(result,'$.resource')='meals'").run();
    db.exec("DELETE FROM opinions WHERE rowid IN (SELECT o.rowid FROM opinions o WHERE EXISTS (SELECT 1 FROM opinions x WHERE x.owner_id=o.owner_id AND json_extract(x.data,'$.restaurantId')=json_extract(o.data,'$.restaurantId') AND json_extract(x.data,'$.personId')=json_extract(o.data,'$.personId') AND COALESCE(json_extract(x.data,'$.dishId'),'')=COALESCE(json_extract(o.data,'$.dishId'),'') AND (x.updated_at > o.updated_at OR (x.updated_at = o.updated_at AND x.rowid > o.rowid))))");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_opinions_target ON opinions(owner_id, json_extract(data,'$.restaurantId'), json_extract(data,'$.personId'), COALESCE(json_extract(data,'$.dishId'),''))");
  })();
}

function migrateBrandSharing(db: FoodDB, dataDir: string) {
  db.exec('CREATE TABLE IF NOT EXISTS brands (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)))');
  db.exec('CREATE INDEX IF NOT EXISTS idx_brands_owner ON brands(owner_id)');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_brands_owner_name ON brands(owner_id, json_extract(data,'$.nameKey'))");

  const restaurants = db.prepare('SELECT id, owner_id, data FROM restaurants').all() as { id: string; owner_id: string; data: string }[];
  const dishes = db.prepare('SELECT id, owner_id, data FROM dishes').all() as { id: string; owner_id: string; data: string }[];
  const opinions = db.prepare('SELECT id, owner_id, data FROM opinions').all() as { id: string; owner_id: string; data: string }[];
  if (restaurants.length || dishes.length || opinions.length) {
    const backup = {
      at: new Date().toISOString(),
      restaurants: restaurants.map(r => ({ id: r.id, ownerId: r.owner_id, ...JSON.parse(r.data) })),
      dishes: dishes.map(r => ({ id: r.id, ownerId: r.owner_id, ...JSON.parse(r.data) })),
      opinions: opinions.map(r => ({ id: r.id, ownerId: r.owner_id, ...JSON.parse(r.data) }))
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    writeFileSync(join(dataDir, `brand-migration-backup-${stamp}.json`), JSON.stringify(backup, null, 2), { mode: 0o600 });
  }

  const brandByRestaurant = new Map<string, string>();
  for (const row of restaurants) {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    let changed = false;
    if (typeof data.brandId !== 'string') { data.brandId = ''; changed = true; }
    if (typeof data.brandName !== 'string') { data.brandName = ''; changed = true; }
    if (typeof data.brandId === 'string' && data.brandId && !data.brandName) {
      const brand = db.prepare('SELECT data FROM brands WHERE owner_id=? AND id=?').get(row.owner_id, data.brandId) as { data: string } | undefined;
      if (brand) { data.brandName = (JSON.parse(brand.data) as { name?: string }).name ?? ''; changed = true; }
    }
    brandByRestaurant.set(row.id, typeof data.brandId === 'string' && data.brandId ? data.brandId : row.id);
    if (changed) db.prepare('UPDATE restaurants SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
  }

  for (const row of dishes) {
    const data = JSON.parse(row.data) as { restaurantId?: string; brandId?: string };
    const current = typeof data.brandId === 'string' ? data.brandId : '';
    const brandId = current || (data.restaurantId ? brandByRestaurant.get(data.restaurantId) : '') || data.restaurantId || '';
    if (brandId && current !== brandId) {
      data.brandId = brandId;
      db.prepare('UPDATE dishes SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
    }
  }

  db.exec("DELETE FROM opinions WHERE rowid IN (SELECT o.rowid FROM opinions o WHERE json_extract(o.data,'$.dishId') IS NOT NULL AND EXISTS (SELECT 1 FROM opinions x WHERE x.owner_id=o.owner_id AND json_extract(x.data,'$.dishId')=json_extract(o.data,'$.dishId') AND json_extract(x.data,'$.personId')=json_extract(o.data,'$.personId') AND (x.updated_at > o.updated_at OR (x.updated_at = o.updated_at AND x.rowid > o.rowid))))");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_opinions_dish ON opinions(owner_id, json_extract(data,'$.personId'), json_extract(data,'$.dishId')) WHERE json_extract(data,'$.dishId') IS NOT NULL");
}
