import { useMemo, useState } from 'react';
import type { FoodLocation } from '../../../shared/geo.js';
import { api } from '../api.js';
import { Button, Field, Notice, useLoad } from './Ui.js';
import { FoodMap, type MapConfig, type MapView } from './FoodMap.js';
import { PlaceSearch, PlaceResults, usePlaces, type SearchScope } from './usePlaces.js';

export type PlaceValue = { address: string; location: FoodLocation | null; name?: string };

export function PlacePicker({ address, location, required = false, keyword = '', hint, onChange }: { address: string; location?: FoodLocation | null; required?: boolean; keyword?: string; hint?: string; onChange: (v: PlaceValue) => void }) {
  const [open, setOpen] = useState(false);
  const places = usePlaces();
  const config = useLoad(() => open ? api<MapConfig>('/maps/config') : Promise.resolve(null), [open]);
  const [view, setView] = useState<MapView | null>(null);
  const { candidate } = places;
  const points = useMemo(() => {
    if (candidate) return [{ id: 'candidate', ...candidate.location }];
    if (places.rows.length) return places.rows.map((r, i) => ({ id: String(i), ...r.location }));
    return location ? [{ id: 'saved', ...location }] : [];
  }, [candidate, places.rows, location]);
  const scope = useMemo<SearchScope>(() => view ? { center: { ...view.center, crs: 'GCJ-02' } } : {}, [view]);
  const viewportScope = useMemo<SearchScope | undefined>(() => view?.userMoved && view.bounds ? { viewport: view.bounds } : undefined, [view]);
  function cancel() { places.clear(); setOpen(false); }

  return <div className="place-picker">
    <div className="place-address-row">
      <Field label={required ? '店铺地址（必填）' : '店铺地址'} hint={hint}>
        <input required={required} maxLength={300} value={address}
          onChange={e => onChange({ address: e.target.value, location: null })} />
      </Field>
      <Button variant="soft" onClick={() => { if (open) cancel(); else setOpen(true); }} aria-expanded={open}>地图选店</Button>
    </div>
    {location && <p className="muted small">已标记地图位置<Button variant="ghost" onClick={() => onChange({ address, location: null })}>移除位置</Button></p>}
    {open && <section className="place-panel" aria-label="店铺位置选择">
      <div className="split"><h3>选择店铺位置</h3><Button variant="ghost" onClick={cancel}>取消选址</Button></div>
      {config.error && <Notice tone="error" action={<Button variant="soft" onClick={config.reload}>重试</Button>}>{config.error}</Notice>}
      {config.data && <PlaceSearch places={places} enabled={config.data.searchEnabled} keyword={keyword} scope={scope} viewportScope={viewportScope} />}
      <FoodMap points={points} center={places.center ?? location} variant="candidate" onPick={p => void places.pick(p)} onPoi={p => void places.poi(p)}
        onSelect={id => { const row = places.rows[Number(id)]; if (row) places.choose(row); }} onNear={places.setCenter} onViewChange={setView} />
      {candidate && <section className="card candidate" aria-label="待确认位置">
        <strong>{candidate.name || '手动选中的位置'}</strong>
        <Field label="候选店铺地址"><input value={candidate.address} maxLength={300} onChange={e => places.choose({ ...candidate, address: e.target.value })} /></Field>
        <Button disabled={places.busy || !candidate.address.trim()} onClick={() => {
          onChange({ address: candidate.address.trim(), location: candidate.location, ...(candidate.name ? { name: candidate.name } : {}) }); cancel();
        }}>使用这个位置</Button>
      </section>}
      <PlaceResults places={places} />
    </section>}
  </div>;
}
