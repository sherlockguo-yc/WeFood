import { useEffect, useRef, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { clusterPoints, type MapPoint, type MapPoi } from '../../../shared/geo.js';
import { api, message } from '../api.js';
import { getHome } from '../home.js';
import { Button, Notice, useLoad } from './Ui.js';

export type MapConfig = { jsKey: string; searchEnabled: boolean; provider: 'tencent' };
export type MapView = { center: { lat: number; lng: number }; bounds?: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } }; userMoved: boolean };
type LatLng = { lat?: number; lng?: number; getLat?: () => number; getLng?: () => number };
type Bounds = { getSouthWest: () => LatLng; getNorthEast: () => LatLng };
type Geometry = { id: string; position: LatLng; styleId?: string };
type MapEvent = { latLng?: LatLng; geometry?: { id?: string }; poi?: { name?: string; latLng?: LatLng } | null };
type MapInstance = { on: (event: string, fn: (e: MapEvent) => void) => void; setCenter: (p: LatLng) => void; setZoom: (z: number) => void; getZoom: () => number; fitBounds: (b: unknown, options: object) => void; destroy: () => void; getCenter: () => LatLng; getBounds?: () => Bounds | null };
type MarkerInstance = { on: (event: string, fn: (e: MapEvent) => void) => void; setGeometries: (g: Geometry[]) => void; setStyles: (s: Record<string, unknown>) => void; setMap: (m: MapInstance | null) => void; setStopPropagation: (stop: boolean) => void };
type SDK = {
  Map: new (el: HTMLElement, options: object) => MapInstance;
  LatLng: new (lat: number, lng: number) => LatLng;
  LatLngBounds: new (sw: LatLng, ne: LatLng) => { extend: (p: LatLng) => void };
  MultiMarker: new (o: object) => MarkerInstance;
  MarkerStyle: new (o: object) => unknown;
};
declare global { interface Window { TMap?: SDK } }
let sdkLoad: Promise<SDK> | undefined;

function loadSDK(key: string): Promise<SDK> {
  if (window.TMap) return Promise.resolve(window.TMap);
  if (sdkLoad) return sdkLoad;
  sdkLoad = new Promise<SDK>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://map.qq.com/api/gljs?v=1.exp&key=${encodeURIComponent(key)}`;
    script.async = true; script.referrerPolicy = 'origin';
    const stop = () => { clearTimeout(timer); script.onload = null; script.onerror = null; };
    const timer = setTimeout(() => { stop(); script.remove(); reject(new Error('腾讯地图加载超时')); }, 15_000);
    script.onload = () => { stop(); if (window.TMap) resolve(window.TMap); else reject(new Error('腾讯地图没有成功初始化')); };
    script.onerror = () => { stop(); script.remove(); reject(new Error('腾讯地图加载失败')); };
    document.head.appendChild(script);
  }).catch(e => { sdkLoad = undefined; throw e; });
  return sdkLoad;
}

function coordinates(p?: LatLng | null) {
  const lat = p?.getLat ? p.getLat() : p?.lat, lng = p?.getLng ? p.getLng() : p?.lng;
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
function geoMessage(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? Number((error as { code?: unknown }).code) : 0;
  if (code === 1) return '定位权限被拒绝';
  if (code === 2) return '手机暂时无法提供位置';
  if (code === 3) return '定位超时';
  return message(error);
}
function pin(count: number, color: string) {
  const label = count > 1 ? String(count) : '●';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="44"><path d="M20 43 L10 31 A18 18 0 1 1 30 31 Z" fill="${color}" stroke="#fff" stroke-width="2"/><text x="20" y="24" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#fff">${label}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function FoodMap({ points = [], center, onSelect, onPick, onNear, onPoi, onViewChange, variant = 'private', autoLocate = true, showLocate = true }: {
  points?: MapPoint[]; center?: { lat: number; lng: number } | null;
  onSelect?: (id: string) => void; onPick?: (p: { lat: number; lng: number }) => void;
  onNear?: (p: { lat: number; lng: number }) => void; onPoi?: (p: MapPoi) => void;
  onViewChange?: (view: MapView) => void;
  variant?: 'private' | 'candidate'; autoLocate?: boolean; showLocate?: boolean;
}) {
  const config = useLoad(() => api<MapConfig>('/maps/config'), []);
  const element = useRef<HTMLDivElement>(null);
  const refs = useRef({ points, onSelect, onPick, onNear, onPoi, onViewChange, autoLocate }); refs.current = { points, onSelect, onPick, onNear, onPoi, onViewChange, autoLocate };
  const mapRef = useRef<MapInstance | null>(null);
  const drawRef = useRef<() => void>(() => undefined);
  const fitRef = useRef<() => void>(() => undefined);
  const viewRef = useRef({ userMoved: false, pending: false, programmatic: false });
  const autoTried = useRef(false);
  const [tick, setTick] = useState(0), [error, setError] = useState(''), [nearError, setNearError] = useState(''), [hint, setHint] = useState(''), [ready, setReady] = useState(false), [locating, setLocating] = useState(false);
  const key = config.data?.jsKey;

  /** 程序主动改变视野：不算用户移动，后续数据变化可以继续自动适配。 */
  const programmatic = () => { viewRef.current = { userMoved: false, pending: false, programmatic: true }; };
  const emitView = () => {
    const map = mapRef.current; if (!map || !refs.current.onViewChange) return;
    const c = coordinates(map.getCenter()); if (!c) return;
    const b = map.getBounds?.(), sw = b ? coordinates(b.getSouthWest()) : null, ne = b ? coordinates(b.getNorthEast()) : null;
    refs.current.onViewChange({ center: c, ...(sw && ne ? { bounds: { sw, ne } } : {}), userMoved: viewRef.current.userMoved });
  };

  useEffect(() => {
    if (!key || !element.current) return;
    let live = true; let map: MapInstance | undefined; let markers: MarkerInstance | undefined;
    const el = element.current;
    setError(''); setReady(false);
    /** 只有真实输入才会移动视野；点击标记/底图不算移动。 */
    const onUserInput = () => { viewRef.current.programmatic = false; viewRef.current.pending = true; };
    el.addEventListener('pointerdown', onUserInput);
    el.addEventListener('wheel', onUserInput, { passive: true });
    el.addEventListener('touchstart', onUserInput, { passive: true });
    el.addEventListener('dblclick', onUserInput);
    loadSDK(key).then(T => {
      if (!live || !element.current) return;
      const home = getHome();
      const p = center ?? refs.current.points[0] ?? home?.location ?? { lat: 35, lng: 105 };
      map = new T.Map(element.current, { center: new T.LatLng(p.lat, p.lng), zoom: center || refs.current.points.length === 1 || (!refs.current.points.length && home) ? 15 : 5, pitch: 0, rotation: 0 });
      mapRef.current = map;
      markers = new T.MultiMarker({ map, geometries: [] });
      markers.setStopPropagation(true);
      let clusters = clusterPoints(refs.current.points, map.getZoom());
      const draw = () => {
        if (!map || !markers || !live) return;
        clusters = clusterPoints(refs.current.points, map.getZoom());
        const styles: Record<string, unknown> = {};
        for (const c of clusters) styles[String(c.members.length)] = new T.MarkerStyle({ width: 40, height: 44, anchor: { x: 20, y: 44 }, src: pin(c.members.length, variant === 'candidate' ? '#2F6E83' : '#A8461F') });
        markers.setStyles(styles);
        markers.setGeometries(clusters.map(c => ({ id: c.id, styleId: String(c.members.length), position: new T.LatLng(c.lat, c.lng) })));
      };
      drawRef.current = draw;
      fitRef.current = () => {
        const pts = refs.current.points;
        if (!map || !pts.length) return;
        programmatic();
        if (pts.length === 1) { map.setCenter(new T.LatLng(pts[0].lat, pts[0].lng)); map.setZoom(15); }
        else { const first = new T.LatLng(pts[0].lat, pts[0].lng); const bounds = new T.LatLngBounds(first, first); pts.forEach(x => bounds.extend(new T.LatLng(x.lat, x.lng))); map.fitBounds(bounds, { padding: 48, maxZoom: 16 }); }
        emitView();
      };
      map.on('zoom', draw);
      map.on('bounds_changed', () => {
        const v = viewRef.current;
        if (v.programmatic) { v.programmatic = false; v.userMoved = false; }
        else if (v.pending) v.userMoved = true;
        v.pending = false;
        emitView();
      });
      map.on('click', e => {
        if (e.poi?.name?.trim()) {
          const pos = coordinates(e.poi.latLng);
          if (pos && refs.current.onPoi) refs.current.onPoi({ name: e.poi.name.trim(), ...pos });
          return;
        }
        const pos = coordinates(e.latLng); if (pos) refs.current.onPick?.(pos);
      });
      markers.on('click', e => {
        const c = clusters.find(c => c.id === e.geometry?.id); if (!c || !map) return;
        if (c.members.length === 1) refs.current.onSelect?.(c.members[0].id);
        else { programmatic(); map.setCenter(new T.LatLng(c.lat, c.lng)); map.setZoom(Math.min(map.getZoom() + 3, 20)); emitView(); }
      });
      draw();
      /** 自动定位开启时先让定位决定初始视野，避免先适配全部标记再跳回身边。 */
      if (!refs.current.autoLocate) fitRef.current();
      setReady(true);
      emitView();
    }).catch(e => { if (live) setError(message(e)); });
    return () => {
      live = false;
      el.removeEventListener('pointerdown', onUserInput);
      el.removeEventListener('wheel', onUserInput);
      el.removeEventListener('touchstart', onUserInput);
      el.removeEventListener('dblclick', onUserInput);
      markers?.setMap(null); map?.destroy(); mapRef.current = null; drawRef.current = () => undefined; fitRef.current = () => undefined;
      viewRef.current = { userMoved: false, pending: false, programmatic: false };
    };
  }, [key, tick, variant]);

  /** 数据变化自动适配视野；用户手动拖动或缩放后不再打断。 */
  useEffect(() => { drawRef.current(); if (!viewRef.current.userMoved) fitRef.current(); }, [points]);
  useEffect(() => {
    const map = mapRef.current; if (!center || !map || !window.TMap) return;
    const c = coordinates(map.getCenter());
    if (c && Math.abs(c.lat - center.lat) < 1e-6 && Math.abs(c.lng - center.lng) < 1e-6) return;
    programmatic();
    map.setCenter(new window.TMap.LatLng(center.lat, center.lng)); map.setZoom(15);
    emitView();
  }, [center]);

  function fallbackView() {
    const home = getHome();
    if (home && !refs.current.points.length && mapRef.current && window.TMap) {
      programmatic();
      mapRef.current.setCenter(new window.TMap.LatLng(home.location.lat, home.location.lng));
      mapRef.current.setZoom(15);
      emitView();
    } else {
      fitRef.current();
    }
  }

  async function near(silent = false) {
    if (!navigator.geolocation) {
      const text = '当前浏览器不支持定位，请设置默认位置。';
      if (silent) { setHint(text); fallbackView(); } else setNearError(text);
      return;
    }
    setLocating(true);
    if (!silent) { setNearError(''); setHint(''); }
    try {
      let denied = false;
      try {
        const status = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
        denied = status?.state === 'denied';
      } catch { /* 不支持权限查询时直接请求 */ }
      if (denied) throw { code: 1 };
      const raw = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 20_000, maximumAge: 60_000, enableHighAccuracy: false }));
      const pos = await api<{ lat: number; lng: number }>('/maps/translate', { method: 'POST', json: { lat: raw.coords.latitude, lng: raw.coords.longitude } });
      if (silent && (!refs.current.autoLocate || viewRef.current.userMoved)) return;
      if (mapRef.current && window.TMap) {
        programmatic();
        mapRef.current.setCenter(new window.TMap.LatLng(pos.lat, pos.lng));
        mapRef.current.setZoom(15);
        emitView();
      }
      setHint('');
      refs.current.onNear?.(pos);
    } catch (e) {
      if (silent && (!refs.current.autoLocate || viewRef.current.userMoved)) return;
      const hasRange = !!getHome() || refs.current.points.length > 0;
      const reason = geoMessage(e);
      const suffix = hasRange ? '已按默认范围显示。' : '请允许定位或在「我的」设置默认位置。';
      if (silent) setHint(`未获得定位：${reason}。${suffix}`);
      else setNearError(`${reason}。${suffix}`);
      fallbackView();
    } finally { setLocating(false); }
  }

  useEffect(() => {
    if (!ready || autoTried.current) return;
    autoTried.current = true;
    if (autoLocate) void near(true);
  }, [autoLocate, ready]);

  return <div className="food-map">
    {!config.data ? <Notice tone={config.error ? 'error' : 'info'}>{config.error ?? '正在读取地图配置…'}{config.error && <Button variant="soft" onClick={config.reload}>重试</Button>}</Notice>
      : !key ? <Notice tone="warn">尚未配置地图 Key，底图不可用；可手填地址。</Notice>
      : <>
        {!ready && !error && <p className="muted small">加载地图…</p>}
        {error && <Notice tone="error" action={<Button variant="soft" onClick={() => setTick(x => x + 1)}>重试地图</Button>}>{error}</Notice>}
        {nearError && <Notice tone="error" action={<Button variant="soft" onClick={() => void near()}>重新定位</Button>}>{nearError}</Notice>}
        <div className="map-box">
          <div className="map-canvas" ref={element} aria-label={onPick ? '点击地图选择店铺位置' : '私人店铺地图'} />
          {ready && showLocate && <button type="button" className="map-locate" aria-label="回到我的位置" title="回到我的位置"
            disabled={locating || !config.data.searchEnabled} onClick={() => void near()}><LocateFixed size={18} aria-hidden /></button>}
        </div>
        {hint && <p className="muted small">{hint}<button type="button" className="link-btn" onClick={() => void near()}>重新定位</button></p>}
        {locating && !hint && <p className="muted small">正在定位…</p>}
      </>}
    <p className="muted small">地图来自腾讯；搜索范围和授权定位会发送给地图服务，点评、人物和照片不会发送。</p>
  </div>;
}
