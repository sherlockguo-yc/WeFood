import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../server/database.js';

describe('家庭字段迁移', () => {
  it('旧 users 表会自动增加 family_owner_id 并把自己设为家庭', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wefood-family-migration-'));
    try {
      const db = new Database(join(dir, 'wefood.sqlite'));
      db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user');");
      db.prepare('INSERT INTO users VALUES (?,?,?,?)').run('u1', 'legacy', 'x', 'admin');
      db.close();

      const migrated = openDatabase(dir);
      const columns = migrated.prepare('PRAGMA table_info(users)').all() as { name: string }[];
      expect(columns.some(c => c.name === 'family_owner_id')).toBe(true);
      expect((migrated.prepare('SELECT family_owner_id FROM users WHERE id=?').get('u1') as { family_owner_id: string }).family_owner_id).toBe('u1');
      expect(migrated.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='family_invites'").get()).toBeTruthy();
      migrated.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
