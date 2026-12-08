import { useState } from 'react';
import { ChevronRight, MapPin } from 'lucide-react';
import type { FoodLocation } from '../../../shared/geo.js';
import { Field } from './Ui.js';
import { LocationPickerPage, type PickedPlace } from './LocationPickerPage.js';

export type PlaceValue = { address: string; location: FoodLocation | null; name?: string };

export function PlacePicker({ address, location, required = false, keyword = '', hint, onChange }: { address: string; location?: FoodLocation | null; required?: boolean; keyword?: string; hint?: string; onChange: (v: PlaceValue) => void }) {
  const [open, setOpen] = useState(false);
  return <div className="place-picker">
    <Field label={required ? '店铺地址（必填）' : '店铺地址'} hint={hint} action={
      <button type="button" className="field-inline-action" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <MapPin size={15} aria-hidden /><span>地图选店</span>
      </button>
    }>
      <input required={required} maxLength={300} value={address}
        onChange={e => onChange({ address: e.target.value, location: null })} />
    </Field>
    {location && <div className="place-status">
      <button type="button" className="place-status-view" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <MapPin size={13} aria-hidden /><span>已标记地图位置</span><ChevronRight size={13} aria-hidden />
      </button>
      <button type="button" className="place-status-remove" onClick={() => onChange({ address, location: null })}>移除位置</button>
    </div>}
    {open && <LocationPickerPage title="选择店铺位置" initialLocation={location ?? null} keyword={keyword}
      onClose={() => setOpen(false)}
      onApply={(picked: PickedPlace) => { onChange(picked); setOpen(false); }} />}
  </div>;
}
