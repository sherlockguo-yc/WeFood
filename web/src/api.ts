import type { FoodLocation } from '../../shared/geo.js';
import type { DishOrigin } from '../../shared/dishReferences.js';
export type { FoodLocation } from '../../shared/geo.js';
export type {
  VoiceDraft, VoiceDraftData, DraftDish, DraftOpinion, PlaceCandidate, OpinionConflict, PoiConflict
} from '../../shared/voiceDraft.js';
export type Feeling = 'like' | 'good' | 'neutral' | 'dislike';
export type Base = { id: string; version: number; createdAt: string; updatedAt: string };
export type UserInfo = { id: string; username: string; role: string };
export type Person = Base & { name: string; archived?: boolean };
export type Restaurant = Base & { name: string; brandId?: string; brandName?: string; address: string; location?: FoodLocation | null; note: string; tags: string[]; budget: number | null; archived?: boolean; wantToVisit?: boolean; photos: string[]; menuUrl?: string; menuProgram?: string; menuQr?: string | null };
export type Dish = Base & { name: string; restaurantId: string; brandId?: string; variant: string; origin?: DishOrigin | null; note: string; tags: string[]; archived?: boolean; photos: string[] };
export type Brand = { id: string; name: string; restaurantCount: number; dishCount: number };
export type Opinion = Base & { personId: string; dishId?: string; restaurantId: string; feeling: Feeling | null; again: boolean | null; note: string };
export type TagGroup = { category: string; names: string[] };
export type Period = { unit: 'day' | 'month' | 'forever'; count: number };
export type PublicOpinion = { person: string; feeling: Feeling | null; again: boolean | null; note: string };
export type PublicSnapshot = {
  title: string;
  expiresAt?: string | null;
  restaurants: { name: string; address: string; tags: string[]; photos: string[]; opinions: PublicOpinion[]; dishes: { name: string; variant: string; tags: string[]; photos: string[]; opinions: PublicOpinion[] }[] }[];
};

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public detail?: unknown) { super(message); }
}

let csrf = '';
const unauthorized = new Set<() => void>();
export const setCsrf = (token: string) => { csrf = token; };
export const onUnauthorized = (fn: () => void) => { unauthorized.add(fn); return () => { unauthorized.delete(fn); }; };

type Init = Omit<RequestInit, 'body'> & { json?: unknown; body?: BodyInit; key?: string };

/** 网关层失败：请求没到达源站，或响应在链路中途丢失，重复发送不会产生副作用。 */
const GATEWAY_STATUS = new Set([502, 503, 504]);
const MAX_ATTEMPTS = 3;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function api<T>(path: string, init: Init = {}): Promise<T> {
  const { json, key, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  const headers = new Headers(rest.headers);
  let body = rest.body;
  if (json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(json); }
  if (method !== 'GET') headers.set('X-CSRF-Token', csrf);
  if (key) headers.set('Idempotency-Key', key);
  /** 只有重复发送不会留下多余数据的请求才重试：读操作、带幂等标识的写入，以及照片上传（未被引用的附件 7 天后自动清理）。 */
  const repeatable = method === 'GET' || method === 'HEAD' || !!key || path === '/photos';
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`/api${path}`, { ...rest, method, headers, body, credentials: 'same-origin' });
    } catch {
      if (repeatable && attempt < MAX_ATTEMPTS) { await pause(attempt * 800); continue; }
      throw new ApiError(0, 'NETWORK', '网络连接失败，已填写的内容仍保留，请稍后重试');
    }
    const payload = (await res.json().catch(() => null)) as { data?: T; error?: { code: string; message: string; detail?: unknown } } | null;
    if (!res.ok) {
      if (repeatable && GATEWAY_STATUS.has(res.status) && attempt < MAX_ATTEMPTS) { await pause(attempt * 800); continue; }
      if (res.status === 401 && !/^\/auth\/(login|setup|register|status)/.test(path)) unauthorized.forEach(fn => fn());
      if (GATEWAY_STATUS.has(res.status)) throw new ApiError(res.status, 'GATEWAY', `服务暂时没有响应，已自动重试 ${MAX_ATTEMPTS} 次仍未成功，请稍后再试`);
      throw new ApiError(res.status, payload?.error?.code ?? 'HTTP', payload?.error?.message ?? `请求失败（${res.status}）`, payload?.error?.detail);
    }
    return payload?.data as T;
  }
}

export const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请重试');

/** 非 HTTPS 局域网访问时 crypto.randomUUID 不可用，统一用 getRandomValues 生成保存标识。 */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
