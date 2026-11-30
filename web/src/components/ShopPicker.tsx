import { useMemo, useState } from 'react';
import { api, message, newKey, type Restaurant } from '../api.js';
import { Button, Notice, useLoad } from './Ui.js';
import { FoodMap, type MapConfig } from './FoodMap.js';
import { PlaceSearch, PlaceResults, usePlaces } from './usePlaces.js';
import type { MapPoint, Place } from '../../../shared/geo.js';

export function ShopPicker({ onPick }: { onPick: (restaurant: Restaurant) => void }) {
  const places = usePlaces();
  const config = useLoad(() => api<MapConfig>('/maps/config'), []);
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [keys] = useState(() => new Map<string, string>());

  const own = useMemo<MapPoint[]>(() => (shops.data ?? []).flatMap(r => !r.archived && r.location ? [{ id: r.id, ...r.location }] : []), [shops.data]);
  const candidates = useMemo<MapPoint[]>(() => places.rows.map((p, i) => ({ id: `poi:${i}`, ...p.location })), [places.rows]);
  const searchMode = places.rows.length > 0;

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

  function pickOwn(id: string) {
    const restaurant = shops.data?.find(r => r.id === id);
    if (restaurant && !restaurant.archived) onPick(restaurant);
  }

  return <>
    <p className="muted small">点地图上自己的店，或在下面搜索店名。</p>
    <FoodMap points={searchMode ? candidates : own} variant={searchMode ? 'candidate' : 'private'}
      onCenter={setMapCenter}
      onSelect={id => {
        if (id.startsWith('poi:')) {
          const place = places.rows[Number(id.slice(4))];
          if (place) void choosePlace(place);
          return;
        }
        pickOwn(id);
      }} />
    {searchMode && <Button variant="ghost" onClick={() => { places.clear(true); setError(''); }}>回到我的店铺</Button>}
    {error && <Notice tone="error">{error}</Notice>}
    {config.data
      ? <PlaceSearch places={places} enabled={config.data.searchEnabled} mapCenter={mapCenter} />
      : config.error
        ? <Notice tone="error" action={<Button variant="soft" onClick={config.reload}>重试</Button>}>{config.error}</Notice>
        : <p className="muted small">正在读取地图配置…</p>}
    {shops.error && <Notice tone="error" action={<Button variant="soft" onClick={shops.reload}>重试加载店铺</Button>}>{shops.error}</Notice>}
    <PlaceResults places={places} onChoose={place => void choosePlace(place)} disabled={busy} />
    <p className="muted small">地图只用于选店；菜品和评价在选好之后填写。</p>
  </>;
}
