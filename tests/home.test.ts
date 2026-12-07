import { describe, it, expect, vi } from 'vitest';
import type { HomeLocation } from '../shared/geo.js';

const home: HomeLocation = { address: '深圳市南山区科技园', location: { lat: 22.5405, lng: 113.9345, crs: 'GCJ-02', source: 'manual' } };
const LEGACY_KEY = 'wefood:home';
const DONE_KEY = 'wefood:home:migrated';

function installStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); }
    }
  });
  return store;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function mockFetch(handler?: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return handler ? handler(url, init) : json({ data: home });
  }) as unknown as typeof fetch;
  return calls;
}

const load = async () => { vi.resetModules(); return import('../web/src/home.js'); };

describe('默认位置跟着账号走', () => {
  it('账号已有位置时直接进入缓存，并清掉这台设备的旧值', async () => {
    const store = installStorage({ [LEGACY_KEY]: JSON.stringify(home) });
    const calls = mockFetch();
    const module = await load();
    await module.initHome(home);
    expect(module.getHome()).toEqual(home);
    expect(calls).toHaveLength(0);
    expect(store.has(LEGACY_KEY)).toBe(false);
    expect(store.get(DONE_KEY)).toBe('1');
  });

  it('账号还没有位置时，把旧版本存在这台设备的值上传一次', async () => {
    const store = installStorage({ [LEGACY_KEY]: JSON.stringify(home) });
    const calls = mockFetch();
    const module = await load();
    await module.initHome(null);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/settings/home');
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init.body))).toEqual(home);
    expect(module.getHome()).toEqual(home);
    expect(store.has(LEGACY_KEY)).toBe(false);

    await module.initHome(null);
    expect(calls).toHaveLength(1);
  });

  it('迁移失败时保留设备上的值，下次打开再试', async () => {
    const store = installStorage({ [LEGACY_KEY]: JSON.stringify(home) });
    mockFetch(() => json({ error: { code: 'SERVER', message: '保存失败' } }, 500));
    const module = await load();
    await module.initHome(null);
    expect(module.getHome()).toBe(null);
    expect(store.has(LEGACY_KEY)).toBe(true);
    expect(store.has(DONE_KEY)).toBe(false);
  });

  it('保存和清除都走账号接口并同步缓存', async () => {
    installStorage();
    const calls = mockFetch();
    const module = await load();
    expect(await module.saveHome(home)).toEqual(home);
    expect(module.getHome()).toEqual(home);
    expect(calls[0]).toMatchObject({ url: '/api/settings/home' });
    expect(calls[0].init.method).toBe('PUT');
    await module.clearHome();
    expect(module.getHome()).toBe(null);
    expect(calls[1].init.method).toBe('DELETE');
  });
});
