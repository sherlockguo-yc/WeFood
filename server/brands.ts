import { randomUUID } from 'node:crypto';
import { brandNameKey, normalizeBrandName } from '../shared/brands.js';
import type { FoodDB } from './database.js';
import { fail } from './errors.js';

type Row = { id: string; version: number; created_at: string; updated_at: string; data: string };
export type BrandRec = { id: string; version: number; createdAt: string; updatedAt: string; name: string; nameKey: string };

const toBrand = (row: Row): BrandRec => {
  const data = JSON.parse(row.data) as { name: string; nameKey?: string };
  return { id: row.id, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at, name: data.name, nameKey: data.nameKey ?? brandNameKey(data.name) };
};

/** 菜品/店铺归属的品牌键：独立小店使用自己的 ID。 */
export const brandKeyOf = (record: { id: string; brandId?: unknown }) =>
  typeof record.brandId === 'string' && record.brandId.trim() ? record.brandId : record.id;

/** 菜品的品牌键；旧数据没有 brandId 时回退到录入分店。 */
export const dishBrandId = (dish: { id: string; brandId?: unknown; restaurantId?: unknown }) =>
  typeof dish.brandId === 'string' && dish.brandId.trim()
    ? dish.brandId
    : typeof dish.restaurantId === 'string' ? dish.restaurantId : '';

export function listBrands(db: FoodDB, owner: string): BrandRec[] {
  return (db.prepare('SELECT * FROM brands WHERE owner_id=? ORDER BY created_at ASC, rowid ASC').all(owner) as Row[]).map(toBrand);
}

export function getBrand(db: FoodDB, owner: string, id: string): BrandRec | undefined {
  const row = db.prepare('SELECT * FROM brands WHERE owner_id=? AND id=?').get(owner, id) as Row | undefined;
  return row ? toBrand(row) : undefined;
}

export function findBrandByName(db: FoodDB, owner: string, name: string): BrandRec | undefined {
  const key = brandNameKey(name);
  if (!key) return undefined;
  const row = db.prepare("SELECT * FROM brands WHERE owner_id=? AND json_extract(data,'$.nameKey')=?").get(owner, key) as Row | undefined;
  if (row) return toBrand(row);
  return listBrands(db, owner).find(brand => brand.nameKey === key);
}

export function ensureBrand(db: FoodDB, owner: string, rawName: string): BrandRec {
  const name = normalizeBrandName(rawName);
  if (!name) fail(400, 'VALIDATION', '请填写品牌名');
  const existing = findBrandByName(db, owner, name);
  if (existing) return existing;
  const id = randomUUID(), now = new Date().toISOString(), key = brandNameKey(name);
  try {
    db.prepare('INSERT INTO brands (id,owner_id,version,created_at,updated_at,data) VALUES (?,?,?,?,?,?)')
      .run(id, owner, 1, now, now, JSON.stringify({ name, nameKey: key }));
  } catch (error) {
    const unique = (error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/.test((error as Error).message ?? '');
    if (unique) {
      const again = findBrandByName(db, owner, name);
      if (again) return again;
    }
    throw error;
  }
  return getBrand(db, owner, id)!;
}

/** 品牌没有店铺和菜品引用后删除，避免留下空品牌。excludeRestaurantId 用于换品牌时忽略即将更新的当前店。 */
export function deleteBrandIfUnused(db: FoodDB, owner: string, id: string, excludeRestaurantId = '') {
  if (!id) return;
  const restaurant = db.prepare("SELECT 1 FROM restaurants WHERE owner_id=? AND json_extract(data,'$.brandId')=? AND id<>? LIMIT 1").get(owner, id, excludeRestaurantId);
  const dish = db.prepare("SELECT 1 FROM dishes WHERE owner_id=? AND json_extract(data,'$.brandId')=? LIMIT 1").get(owner, id);
  if (!restaurant && !dish) db.prepare('DELETE FROM brands WHERE owner_id=? AND id=?').run(owner, id);
}
