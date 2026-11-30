import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../server/database.js';

describe('场景标签迁移', () => {
  it('旧场景标签改名，菜品场景移除，就餐方式字段移除', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wefood-tags-'));
    try {
      const db = openDatabase(dir);
      db.prepare('INSERT INTO users (id, username, password) VALUES (?,?,?)').run('u1', 'tester', 'x');
      const now = new Date().toISOString();
      const insert = (table: string, id: string, data: object) =>
        db.prepare(`INSERT INTO ${table} (id,owner_id,version,created_at,updated_at,data) VALUES (?,?,?,?,?,?)`)
          .run(id, 'u1', 1, now, now, JSON.stringify(data));
      insert('restaurants', 'r1', { name: '老店', tags: ['适合聚餐', '深夜', '清淡'] });
      insert('dishes', 'd1', { name: '老菜', tags: ['适合聚餐', '深夜', '清淡'] });
      insert('tags', 't1', { name: '快手简餐', category: '自定义' });
      insert('meals', 'm1', { restaurantId: 'r1', date: now, mode: 'dine-in', people: [], dishes: [], opinions: [], photos: [] });
      db.close();

      const migrated = openDatabase(dir);
      const restaurant = JSON.parse((migrated.prepare('SELECT data FROM restaurants WHERE id=?').get('r1') as { data: string }).data);
      const dish = JSON.parse((migrated.prepare('SELECT data FROM dishes WHERE id=?').get('d1') as { data: string }).data);
      const tag = JSON.parse((migrated.prepare('SELECT data FROM tags WHERE id=?').get('t1') as { data: string }).data);
      const meal = JSON.parse((migrated.prepare('SELECT data FROM meals WHERE id=?').get('m1') as { data: string }).data);
      expect(restaurant.tags).toEqual(['聚餐', '宵夜', '清淡']);
      expect(dish.tags).toEqual(['清淡']);
      expect(tag.name).toBe('快餐');
      expect(meal).not.toHaveProperty('mode');
      migrated.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
