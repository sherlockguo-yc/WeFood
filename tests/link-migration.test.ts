import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../server/database.js';

describe('店铺链接字段迁移', () => {
  it('从店铺数据和旧分享快照中删除 link', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wefood-link-migration-'));
    try {
      openDatabase(dir).close();
      const raw = new Database(join(dir, 'wefood.sqlite'));
      const now = new Date().toISOString();
      raw.prepare('INSERT INTO users (id, username, password) VALUES (?,?,?)').run('u1', 'legacy', 'x');
      raw.prepare('INSERT INTO restaurants (id,owner_id,version,created_at,updated_at,data) VALUES (?,?,?,?,?,?)').run('r1', 'u1', 1, now, now, JSON.stringify({ name: '老店', address: '旧地址', link: 'https://example.com', tags: [], photos: [] }));
      raw.prepare('INSERT INTO shares (id,owner_id,token,title,created_at,expires_at,revoked,selection,snapshot) VALUES (?,?,?,?,?,?,?,?,?)').run('s1', 'u1', 'token', '旧分享', now, null, 0, JSON.stringify({ title: '旧分享', restaurants: ['r1'], showPeople: false }), JSON.stringify({ title: '旧分享', restaurants: [{ name: '老店', address: '旧地址', link: 'https://example.com', tags: [], photos: [], opinions: [], dishes: [] }], photos: [] }));
      raw.exec('DROP TABLE schema_migrations');
      raw.close();

      const migrated = openDatabase(dir);
      const restaurant = JSON.parse((migrated.prepare('SELECT data FROM restaurants WHERE id=?').get('r1') as { data: string }).data);
      const snapshot = JSON.parse((migrated.prepare('SELECT snapshot FROM shares WHERE id=?').get('s1') as { snapshot: string }).snapshot);
      expect(restaurant).not.toHaveProperty('link');
      expect(snapshot.restaurants[0]).not.toHaveProperty('link');
      migrated.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
