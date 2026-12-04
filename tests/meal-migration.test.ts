import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../server/database.js';

describe('旧餐次数据迁移', () => {
  it('删除 meals 表、清理 mealId，并合并同一对象的重复评价', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wefood-meal-migration-'));
    try {
      openDatabase(dir).close();
      const raw = new Database(join(dir, 'wefood.sqlite'));
      raw.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY); CREATE TABLE meals (id TEXT PRIMARY KEY, owner_id TEXT, version INTEGER, created_at TEXT, updated_at TEXT, data TEXT);');
      raw.exec('DROP INDEX IF EXISTS idx_opinions_target');
      raw.exec('DROP INDEX IF EXISTS idx_opinions_dish');
      raw.prepare('INSERT INTO users (id, username, password) VALUES (?,?,?)').run('u1', 'legacy', 'x');
      raw.prepare('INSERT INTO idempotency_keys (owner_id,key,digest,result) VALUES (?,?,?,?)').run('u1', 'old-meal-key', 'd', JSON.stringify({ resource: 'meals', id: 'm1' }));
      const now = new Date().toISOString();
      raw.prepare('INSERT INTO meals (id,owner_id,version,created_at,updated_at,data) VALUES (?,?,?,?,?,?)').run('m1', 'u1', 1, now, now, JSON.stringify({ date: now, note: '旧餐次', opinions: [] }));
      const insert = raw.prepare('INSERT INTO opinions (id,owner_id,version,created_at,updated_at,data) VALUES (?,?,?,?,?,?)');
      insert.run('o1', 'u1', 1, now, now, JSON.stringify({ restaurantId: 'r1', personId: 'p1', dishId: 'd1', mealId: 'm1', feeling: 'like', note: '旧' }));
      insert.run('o2', 'u1', 1, now, now, JSON.stringify({ restaurantId: 'r1', personId: 'p1', dishId: 'd1', mealId: 'm2', feeling: 'good', note: '新' }));
      raw.exec('DROP TABLE schema_migrations');
      raw.close();

      const migrated = openDatabase(dir);
      expect(readdirSync(dir).filter(f => f.startsWith('meals-backup-'))).toHaveLength(1);
      expect(migrated.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meals'").get()).toBeUndefined();
      expect(migrated.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_opinions_target'").get()).toBeTruthy();
      expect(migrated.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'").get()).toBeUndefined();
      expect(migrated.prepare('SELECT key FROM idempotency_keys').all()).toHaveLength(0);
      const rows = migrated.prepare('SELECT data FROM opinions').all() as { data: string }[];
      expect(rows).toHaveLength(1);
      expect(JSON.parse(rows[0].data)).toMatchObject({ feeling: 'good', note: '新' });
      expect(JSON.parse(rows[0].data)).not.toHaveProperty('mealId');
      migrated.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
