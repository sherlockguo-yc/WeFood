import { useMemo, useState } from 'react';
import { api, message, newKey, type Brand, type Restaurant } from '../api.js';
import { suggestBrandName } from '../../../shared/brands.js';
import { navigate } from '../router.js';
import { Button, Link, Notice, useLoad } from './Ui.js';
import { FoodMap, type MapConfig, type MapView } from './FoodMap.js';
import { PlaceSearch, PlaceResults, usePlaces, type SearchScope } from './usePlaces.js';
import type { MapPoint } from '../../../shared/geo.js';

export function MapExplorer({ points, focusId, onClearFocus, onSelect, onRefresh }: { points: MapPoint[]; focusId?: string; onClearFocus?: () => void; onSelect: (id: string) => void; onRefresh: () => void }) {
  const places = usePlaces();
  const config = useLoad(() => api<MapConfig>('/maps/config'), []);
  const library = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const brands = useLoad(() => api<Brand[]>('/brands'), []);
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [view, setView] = useState<MapView | null>(null);
  const [saveKeys] = useState(() => new Map<string, string>());
  const { candidate } = places;
  const found = candidate?.location.providerId ? library.data?.find(r => r.location?.source === 'tencent' && r.location.providerId === candidate.location.providerId) : undefined;
  const brandHint = candidate && !found ? suggestBrandName(candidate.name, brands.data ?? []) : null;
  const candidates = useMemo(() => candidate ? [{ id: 'candidate', ...candidate.location }]
    : places.rows.map((p, i) => ({ id: `poi:${i}`, ...p.location })), [candidate, places.rows]);
  const searchMode = !!(candidate || places.rows.length);
  const focus = focusId ? points.find(p => p.id === focusId) : undefined;
  const mapPoints = searchMode ? candidates : focus ? [focus] : points;
  const mapCenter = searchMode ? places.center : focus ?? places.center;
  /** 默认搜地图中心附近；用户手动拖动后才提供「搜索此区域」按当前视野精确检索。 */
  const scope = useMemo<SearchScope>(() => view ? { center: { ...view.center, crs: 'GCJ-02' } } : {}, [view]);
  const viewportScope = useMemo<SearchScope | undefined>(() => view?.userMoved && view.bounds ? { viewport: view.bounds } : undefined, [view]);

  async function save(brandName = '') {
    if (!candidate || !candidate.address.trim() || !candidate.name.trim()) return;
    setSaving(true); setError('');
    try {
      let restaurant = found;
      if (!restaurant) {
        const id = candidate.location.providerId || `${candidate.name}:${candidate.location.lat}:${candidate.location.lng}`;
        if (!saveKeys.has(id)) saveKeys.set(id, newKey());
        restaurant = await api<Restaurant>('/restaurants', { method: 'POST', key: saveKeys.get(id), json: { name: candidate.name, address: candidate.address, location: candidate.location, ...(brandName ? { brandName } : {}) } });
      }
      if (restaurant.archived) { navigate(`/restaurants/${restaurant.id}`); return; }
      library.reload(); onRefresh(); setNotice('已加入记忆库');
    } catch (e) { setError(message(e)); } finally { setSaving(false); }
  }

  return <>
    {config.error && <Notice tone="error" action={<Button variant="soft" onClick={config.reload}>重试</Button>}>{config.error}</Notice>}
    {config.data && <PlaceSearch places={places} enabled={config.data.searchEnabled} scope={scope} viewportScope={viewportScope} />}
    <div className="map-legend">
      <p className="muted small">{searchMode ? '蓝色：地图候选' : focus ? '橙色：这家店' : '橙色：我的店'}</p>
      {!!focus && !searchMode && onClearFocus && <button type="button" className="link-btn" onClick={onClearFocus}>显示全部店铺</button>}
    </div>
    <FoodMap points={mapPoints} center={mapCenter} variant={searchMode ? 'candidate' : 'private'} autoLocate={!searchMode && !focus} onNear={places.setCenter} onViewChange={setView}
      onPoi={p => { setNotice(''); setError(''); onSelect(''); void places.poi(p); }}
      onSelect={id => { if (searchMode) { const p = places.rows[Number(id.slice(4))]; if (p) places.choose(p); } else onSelect(id); }} />
    {searchMode && <Button variant="ghost" onClick={() => { places.clear(true); library.reload(); onRefresh(); }}>回到自己的店铺</Button>}
    {notice && <Notice tone="ok">{notice}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {candidate && <section className="card map-result" aria-label="地图店铺卡片">
      <h2>{candidate.name}</h2><p className="small">{candidate.address || '地址缺失'}</p><p className="muted small">{candidate.category}</p>
      {brandHint && <p className="muted small">可能是{brandHint.restaurantCount > 1 ? '连锁品牌' : '品牌'}「{brandHint.name}」，已有 {brandHint.restaurantCount} 家分店。<button type="button" className="link-btn" onClick={() => void save(brandHint.name)}>按这个品牌加入</button></p>}
      {found ? <>
        <p className="muted small">{found.archived ? '已归档' : '已收录'}</p>
        <div className="row"><Link to={`/restaurants/${found.id}`} className="btn btn-soft">查看已有食记</Link></div>
      </> : <div className="row"><Button variant="soft" disabled={saving || !candidate.address.trim()} onClick={() => void save()}>加入记忆库</Button></div>}
    </section>}
    <PlaceResults places={places} />
  </>;
}
