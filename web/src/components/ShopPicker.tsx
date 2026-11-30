import { useMemo, useRef, useState } from 'react';
import { api, message, newKey, type Restaurant } from '../api.js';
import { Button, Field, Notice, useLoad } from './Ui.js';
import { FoodMap, type MapConfig } from './FoodMap.js';
import { PlaceSearch, PlaceResults, usePlaces } from './usePlaces.js';
import { cityFromAddress, type MapPoint, type Place } from '../../../shared/geo.js';

type ManualPoint = { lat: number; lng: number; name: string; address: string };

const digest = (value: string) => {
  let hash = 7;
  for (const char of value) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash.toString(36);
};

export function ShopPicker({ onPick }: { onPick: (restaurant: Restaurant) => void }) {
  const places = usePlaces();
  const config = useLoad(() => api<MapConfig>('/maps/config'), []);
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [manual, setManual] = useState<ManualPoint | null>(null);
  const [reverseBusy, setReverseBusy] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [keys] = useState(() => new Map<string, string>());
  const reverseTicket = useRef(0);

  const own = useMemo<MapPoint[]>(() => (shops.data ?? []).flatMap(r => !r.archived && r.location ? [{ id: r.id, ...r.location }] : []), [shops.data]);
  const candidates = useMemo<MapPoint[]>(() => places.rows.map((p, i) => ({ id: `poi:${i}`, ...p.location })), [places.rows]);
  const searchMode = places.rows.length > 0;
  const defaultRegion = useMemo(() => {
    const counts = new Map<string, number>();
    for (const restaurant of shops.data ?? []) {
      const city = cityFromAddress(restaurant.address);
      if (city) counts.set(city, (counts.get(city) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  }, [shops.data]);
  const manualPoint = useMemo<MapPoint[] | null>(() => manual ? [{ id: 'manual', lat: manual.lat, lng: manual.lng }] : null, [manual?.lat, manual?.lng]);
  const points = manualPoint ?? (searchMode ? candidates : own);

  async function choosePlace(place: Place) {
    if (busy) return;
    const existing = place.location.providerId
      ? shops.data?.find(r => r.location?.source === 'tencent' && r.location.providerId === place.location.providerId)
      : undefined;
    if (existing?.archived) { setError('这家店已归档，请先在店铺详情里恢复'); return; }
    setBusy(true); setError('');
    try {
      let restaurant = existing;
      if (!restaurant) {
        const id = place.location.providerId || `${place.name}:${place.location.lat}:${place.location.lng}`;
        if (!keys.has(id)) keys.set(id, newKey());
        restaurant = await api<Restaurant>('/restaurants', {
          method: 'POST',
          key: keys.get(id),
          json: { name: place.name, address: place.address, location: place.location }
        });
      }
      if (restaurant.archived) { setError('这家店已归档，请先在店铺详情里恢复'); setBusy(false); return; }
      setBusy(false);
      onPick(restaurant);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  function startManual(point: { lat: number; lng: number }) {
    const ticket = ++reverseTicket.current;
    setManual({ ...point, name: '', address: '' });
    setReverseBusy(true);
    setError('');
    void api<{ address: string }>('/maps/reverse', { method: 'POST', json: point })
      .then(r => {
        if (reverseTicket.current === ticket) setManual(m => m ? { ...m, address: m.address.trim() ? m.address : r.address } : m);
      })
      .catch(e => {
        if (reverseTicket.current === ticket) setError(`${message(e)}，位置已保留，请手填店铺地址`);
      })
      .finally(() => {
        if (reverseTicket.current === ticket) setReverseBusy(false);
      });
  }

  async function createManual() {
    if (!manual || manualSaving) return;
    const name = manual.name.trim(), address = manual.address.trim();
    if (!name) { setError('请填写店铺名'); return; }
    if (!address) { setError('请填写店铺地址'); return; }
    setManualSaving(true);
    setError('');
    try {
      const payload = { name, address, location: { lat: manual.lat, lng: manual.lng, crs: 'GCJ-02' as const, source: 'manual' as const } };
      const restaurant = await api<Restaurant>('/restaurants', { method: 'POST', key: `manual-${digest(JSON.stringify(payload))}`, json: payload });
      setManualSaving(false);
      onPick(restaurant);
    } catch (e) {
      setError(message(e));
      setManualSaving(false);
    }
  }

  function pickOwn(id: string) {
    const restaurant = shops.data?.find(r => r.id === id);
    if (restaurant && !restaurant.archived) onPick(restaurant);
  }

  return <>
    <p className="muted small">点地图空白处标记一家地图上没有的店；也可以点自己的店或搜索店名。</p>
    <FoodMap points={points} variant={searchMode && !manual ? 'candidate' : 'private'} autoLocate
      onPick={startManual}
      onPoi={p => { setManual(null); void places.poi(p); }}
      onSelect={id => {
        if (id.startsWith('poi:')) {
          const place = places.rows[Number(id.slice(4))];
          if (place) void choosePlace(place);
          return;
        }
        pickOwn(id);
      }} />
    {error && <Notice tone="error">{error}</Notice>}
    {manual && <section className="card" aria-label="标记这个地点">
      <div className="split">
        <h3 className="sub-title">标记这个地点</h3>
        <Button variant="ghost" onClick={() => setManual(null)}>取消</Button>
      </div>
      <p className="muted small">{manual.lat.toFixed(6)}, {manual.lng.toFixed(6)} · GCJ-02</p>
      <Field label="店铺名（必填）">
        <input value={manual.name} maxLength={120} onChange={e => setManual(m => m ? { ...m, name: e.target.value } : m)} placeholder="地图上没有这家店，手动填写店名" />
      </Field>
      <Field label="店铺地址（必填）" hint={reverseBusy ? '正在解析地址…' : '可手动修改'}>
        <input value={manual.address} maxLength={300} onChange={e => setManual(m => m ? { ...m, address: e.target.value } : m)} placeholder="例如：广州市天河区体育西路 100 号" />
      </Field>
      <Button className="btn-block" disabled={manualSaving || !manual.name.trim() || !manual.address.trim()} onClick={() => void createManual()}>{manualSaving ? '正在保存店铺…' : '用这个地点记录'}</Button>
    </section>}
    {searchMode && <Button variant="ghost" onClick={() => { places.clear(true); setError(''); }}>回到我的店铺</Button>}
    <section className="card" aria-label="搜索店铺">
      <h2 className="card-title">搜索店铺</h2>
      {config.data
        ? <PlaceSearch places={places} enabled={config.data.searchEnabled} initialRegion={defaultRegion} />
        : config.error
          ? <Notice tone="error" action={<Button variant="soft" onClick={config.reload}>重试</Button>}>{config.error}</Notice>
          : <p className="muted small">正在读取地图配置…</p>}
      {shops.error && <Notice tone="error" action={<Button variant="soft" onClick={shops.reload}>重试加载店铺</Button>}>{shops.error}</Notice>}
      <PlaceResults places={places} onChoose={place => void choosePlace(place)} disabled={busy} />
    </section>
    <p className="muted small">地图只用于选店；搜不到就点地图空白处标点并手填店名。</p>
  </>;
}
