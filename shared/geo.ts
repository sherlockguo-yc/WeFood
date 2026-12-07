import { z } from 'zod';

export const coordinatesSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const locationSchema = coordinatesSchema.extend({
  crs: z.literal('GCJ-02'), source: z.enum(['manual', 'tencent']), providerId: z.string().trim().min(1).max(200).optional()
}).refine(p => p.source !== 'tencent' || !!p.providerId, '腾讯地点需有地点 ID');
export type FoodLocation = z.infer<typeof locationSchema>;
/** 默认位置：定位失败时地图的起点，跟着账号走。 */
export const homeLocationSchema = z.object({ address: z.string().trim().min(1).max(300), location: locationSchema });
export type HomeLocation = z.infer<typeof homeLocationSchema>;
export type Place = { name: string; address: string; category: string; location: FoodLocation; distance?: number; city?: string; district?: string };
export type MapPoi = { name: string; lat: number; lng: number };
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180, dlat = (b.lat - a.lat) * rad, dlng = (b.lng - a.lng) * rad;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dlng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

const normalized = (keyword: string) => keyword.trim().toLowerCase().replace(/\s+/g, '');
/** 店名是否包含关键词。地图会把「地址里提到关键词」的无关店铺一起返回，需要靠这个区分。 */
export const nameMatches = (place: { name: string }, keyword: string) => normalized(place.name).includes(normalized(keyword));
/** 稳定排序：店名命中的排前面，仅地址提及的排后面，不打乱原有距离顺序。 */
export function rankPlaces<T extends { name: string }>(places: T[], keyword: string): T[] {
  const hit = places.filter(p => nameMatches(p, keyword)), rest = places.filter(p => !nameMatches(p, keyword));
  return [...hit, ...rest];
}
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}
export type MapPoint = { id: string; lat: number; lng: number };
export type PointCluster = { id: string; lat: number; lng: number; members: MapPoint[] };

/** 从中文地址中取城市名，例如“广东省深圳市南山区…”→“深圳市”，“内蒙古自治区呼和浩特市…”→“呼和浩特市”。取不到时返回空串。 */
export function cityFromAddress(address: string): string {
  return address.match(/(?:[^省市]{2,10}(?:省|自治区))?([^市]{2,10}市)/)?.[1] ?? '';
}

export function clusterPoints(points: MapPoint[], zoom: number): PointCluster[] {
  const scale = 256 * 2 ** Math.min(20, Math.max(0, zoom));
  const buckets = new Map<string, MapPoint[]>();
  for (const p of points) {
    const lat = Math.min(85, Math.max(-85, p.lat)) * Math.PI / 180;
    const x = (p.lng + 180) / 360 * scale;
    const y = (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * scale;
    const key = zoom >= 19 ? p.id : `${Math.floor(x / 60)}:${Math.floor(y / 60)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), p]);
  }
  return [...buckets.entries()].map(([key, members]) => ({ id: key, lat: members.reduce((s, p) => s + p.lat, 0) / members.length, lng: members.reduce((s, p) => s + p.lng, 0) / members.length, members }));
}
