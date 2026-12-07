import type { FoodLocation } from '../../shared/geo.js';

export type HomeLocation = { address: string; location: FoodLocation };
const KEY = 'wefood:home';

/** 定位失败时的保底位置，保存在当前设备。 */
export function getHome(): HomeLocation | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<HomeLocation> | null;
    const loc = value?.location;
    if (!value?.address || !loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return null;
    return { address: value.address, location: loc as FoodLocation };
  } catch { return null; }
}

export function setHome(home: HomeLocation) {
  try { localStorage.setItem(KEY, JSON.stringify(home)); } catch { /* 隐私模式下忽略 */ }
}

export function clearHome() {
  try { localStorage.removeItem(KEY); } catch { /* 隐私模式下忽略 */ }
}
