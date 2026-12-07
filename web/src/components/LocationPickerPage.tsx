import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft } from 'lucide-react';
import type { FoodLocation } from '../../../shared/geo.js';
import { api } from '../api.js';
import { getHome } from '../home.js';
import { Button, Field, Notice, useLoad } from './Ui.js';
import { FoodMap, type MapConfig, type MapView } from './FoodMap.js';
import { PlaceSearch, PlaceResults, usePlaces, type SearchScope } from './usePlaces.js';

export type PickedPlace = { address: string; location: FoodLocation; name?: string };

/** 全屏选址页，店铺地址和默认位置共用。 */
export function LocationPickerPage({ title, initialLocation, keyword = '', onApply, onClose }: {
  title: string; initialLocation?: FoodLocation | null; keyword?: string;
  onApply: (place: PickedPlace) => void; onClose: () => void;
}) {
  const places = usePlaces();
  const config = useLoad(() => api<MapConfig>('/maps/config'), []);
  const [view, setView] = useState<MapView | null>(null);
  const { candidate } = places;

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const points = useMemo(() => {
    if (candidate) return [{ id: 'candidate', ...candidate.location }];
    if (places.rows.length) return places.rows.map((row, index) => ({ id: String(index), ...row.location }));
    return initialLocation ? [{ id: 'saved', ...initialLocation }] : [];
  }, [candidate, places.rows, initialLocation]);

  const baseCenter = view?.center ?? places.center ?? initialLocation ?? getHome()?.location ?? null;
  const scope = useMemo<SearchScope>(() => baseCenter ? { center: { ...baseCenter, crs: 'GCJ-02' } } : {}, [baseCenter]);
  const viewportScope = useMemo<SearchScope | undefined>(() => view?.userMoved && view.bounds ? { viewport: view.bounds } : undefined, [view]);

  return createPortal(<div className="place-page" role="dialog" aria-modal="true" aria-labelledby="place-page-title">
    <header className="place-page-head">
      <button type="button" className="place-page-back" aria-label="返回" onClick={onClose} autoFocus><ChevronLeft size={22} aria-hidden /></button>
      <h1 className="place-page-title" id="place-page-title">{title}</h1>
      <span aria-hidden />
    </header>
    <div className="place-page-body">
      {config.error ? <Notice tone="error" action={<Button variant="soft" onClick={config.reload}>重试</Button>}>{config.error}</Notice>
        : !config.data ? <p className="muted small">正在读取地图配置…</p>
        : <>
          <PlaceSearch places={places} enabled={config.data.searchEnabled} keyword={keyword} scope={scope} viewportScope={viewportScope} />
          <p className="muted small">拖动地图到目标区域，再搜索店名或直接点选位置。</p>
          <FoodMap points={points} center={places.center ?? initialLocation} variant="candidate" autoLocate={!initialLocation && !candidate && !places.rows.length}
            onPick={p => void places.pick(p)} onPoi={p => void places.poi(p)}
            onSelect={id => { const row = places.rows[Number(id)]; if (row) places.choose(row); }}
            onNear={places.setCenter} onViewChange={setView} />
          {candidate && <section className="card candidate" aria-label="待确认位置">
            <strong>{candidate.name || '手动选中的位置'}</strong>
            <Field label="候选店铺地址"><input value={candidate.address} maxLength={300} onChange={event => places.choose({ ...candidate, address: event.target.value })} /></Field>
            <Button className="btn-block" disabled={places.busy || !candidate.address.trim()}
              onClick={() => onApply({ address: candidate.address.trim(), location: candidate.location, ...(candidate.name ? { name: candidate.name } : {}) })}>使用这个位置</Button>
          </section>}
          <PlaceResults places={places} />
        </>}
    </div>
  </div>, document.body);
}
