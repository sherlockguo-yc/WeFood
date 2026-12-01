import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../server/database.js';

describe('会话表迁移', () => {
  it('旧 sessions 表会补上 client_id 列', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wefood-session-migration-'));
    try {
      openDatabase(dir).close();
      const raw = new Database(join(dir, 'wefood.sqlite'));
      raw.exec('DROP TABLE sessions; CREATE TABLE sessions (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), token_hash TEXT UNIQUE NOT NULL, csrf TEXT NOT NULL, device TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);');
      raw.exec('DROP TABLE schema_migrations');
      raw.close();

      const migrated = openDatabase(dir);
      const columns = migrated.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
      expect(columns.map(c => c.name)).toContain('client_id');
      migrated.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
