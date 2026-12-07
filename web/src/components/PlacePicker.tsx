import { useState } from 'react';
import type { FoodLocation } from '../../../shared/geo.js';
import { Button, Field } from './Ui.js';
import { LocationPickerPage, type PickedPlace } from './LocationPickerPage.js';

export type PlaceValue = { address: string; location: FoodLocation | null; name?: string };

export function PlacePicker({ address, location, required = false, keyword = '', hint, onChange }: { address: string; location?: FoodLocation | null; required?: boolean; keyword?: string; hint?: string; onChange: (v: PlaceValue) => void }) {
  const [open, setOpen] = useState(false);
  return <div className="place-picker">
    <div className="place-address-row">
      <Field label={required ? '店铺地址（必填）' : '店铺地址'} hint={hint}>
        <input required={required} maxLength={300} value={address}
          onChange={e => onChange({ address: e.target.value, location: null })} />
      </Field>
      <Button variant="soft" onClick={() => setOpen(true)} aria-haspopup="dialog">地图选店</Button>
    </div>
    {location && <p className="muted small">已标记地图位置<Button variant="ghost" onClick={() => onChange({ address, location: null })}>移除位置</Button></p>}
    {open && <LocationPickerPage title="选择店铺位置" initialLocation={location ?? null} keyword={keyword}
      onClose={() => setOpen(false)}
      onApply={(picked: PickedPlace) => { onChange(picked); setOpen(false); }} />}
  </div>;
}
