import type { HomeLocation } from '../../shared/geo.js';
import { ApiError, api } from './api.js';

export type { HomeLocation } from '../../shared/geo.js';

/** 旧版本把默认位置存在这台设备；升级后一次性迁移到账号。 */
const LEGACY_KEY = 'wefood:home';
const LEGACY_DONE_KEY = 'wefood:home:migrated';

/**
 * 默认位置跟着账号走，开机时由 /auth/status 带下来放进内存缓存。
 * 地图组件仍然同步读取，不需要等待请求。
 */
let cache: HomeLocation | null = null;

export function getHome(): HomeLocation | null {
  return cache;
}

/** 未登录或退出后清空缓存，避免下一个账号看到上一个人的位置。 */
export function adoptHome(home: HomeLocation | null) {
  cache = home;
}

/** 用账号里的值初始化；账号还没有时，把旧版本存在这台设备的位置上传一次。 */
export async function initHome(server: HomeLocation | null) {
  cache = server;
  if (server) { dropLegacy(); return; }
  const legacy = legacyHome();
  if (!legacy) return;
  try {
    cache = await api<HomeLocation>('/settings/home', { method: 'PUT', json: legacy });
    dropLegacy();
  } catch (e) {
    /** 旧值本身不合法时丢弃；网络失败则保留，下次打开再迁移。 */
    if (e instanceof ApiError && e.status === 400) dropLegacy();
  }
}

export async function saveHome(next: HomeLocation): Promise<HomeLocation> {
  const saved = await api<HomeLocation>('/settings/home', { method: 'PUT', json: next });
  cache = saved;
  return saved;
}

export async function clearHome(): Promise<void> {
  await api('/settings/home', { method: 'DELETE' });
  cache = null;
}

function legacyHome(): HomeLocation | null {
  try {
    if (localStorage.getItem(LEGACY_DONE_KEY)) return null;
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<HomeLocation> | null;
    const loc = value?.location;
    if (!value?.address || !loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return null;
    return { address: value.address, location: loc as HomeLocation['location'] };
  } catch { return null; }
}

function dropLegacy() {
  try { localStorage.removeItem(LEGACY_KEY); localStorage.setItem(LEGACY_DONE_KEY, '1'); } catch { /* 隐私模式下忽略 */ }
}
