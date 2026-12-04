import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { brandNameKey } from '../../../shared/brands.js';
import { ApiError, api, message, newKey, type Brand, type Dish, type Opinion, type Person, type TagGroup, type Feeling } from '../api.js';
import type { FoodLocation } from '../api.js';
import { Button, Chip, Field, FeelingPicker, Group, Notice, PhotoInput, PhotoStrip, QrInput, Switch, TagInput } from '../components/Ui.js';
import { PlacePicker } from '../components/PlacePicker.js';

export type RestaurantInput = { name: string; brandName: string; address: string; location?: FoodLocation | null; note: string; tags: string[]; budget: number | null; wantToVisit: boolean; photos: string[]; menuQr?: string | null; menuUrl?: string; menuProgram?: string };

export class FormConflictError<T = unknown> extends Error {
  constructor(message: string, public latest: T) { super(message); this.name = 'FormConflictError'; }
}

type DishInput = { name: string; variant: string; note: string; tags: string[]; photos: string[] };

const blankRestaurant = (): RestaurantInput => ({ name: '', brandName: '', address: '', note: '', tags: [], budget: null, wantToVisit: false, photos: [], menuQr: null, menuUrl: '', menuProgram: '' });
const snapshot = (value: RestaurantInput) => JSON.stringify(value);

function FormSection({ title, aside, defaultOpen = true, children }: { title: string; aside?: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return <section className="form-section">
    <button type="button" className="form-section-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <span className="form-section-title">{title}{aside && <span className="form-section-aside">{aside}</span>}</span>
      <span className="form-section-action" aria-hidden="true">{open ? '收起' : '展开'}</span>
    </button>
    <div className="form-section-body" id={id} hidden={!open}>{children}</div>
  </section>;
}

export function RestaurantForm({ initial, groups, brands, submitLabel, onSubmit, onCancel, mode = 'create', onDirtyChange }: { initial?: RestaurantInput; groups: TagGroup[]; brands: Brand[]; submitLabel: string; onSubmit: (v: RestaurantInput) => Promise<void>; onCancel?: () => void; mode?: 'create' | 'edit'; onDirtyChange?: (dirty: boolean) => void }) {
  const [v, setV] = useState<RestaurantInput>(() => initial ?? blankRestaurant());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{ latest: RestaurantInput; message: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const baseline = useRef(snapshot(initial ?? blankRestaurant()));
  const notices = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<RestaurantInput>) => setV(x => ({ ...x, ...patch }));
  const sceneNames = groups.find(g => g.category === '场景')?.names ?? [];
  const otherGroups = groups.filter(g => g.category !== '场景');
  const toggleTag = (tag: string) => set({ tags: v.tags.includes(tag) ? v.tags.filter(t => t !== tag) : [...v.tags, tag] });
  const matchedBrand = v.brandName.trim() ? brands.find(b => brandNameKey(b.name) === brandNameKey(v.brandName)) : undefined;
  const brandChanged = brandNameKey(v.brandName) !== brandNameKey(initial?.brandName ?? '');
  const mergeBrand = matchedBrand && brandChanged && matchedBrand.restaurantCount > 0 ? matchedBrand : undefined;
  const hasMenu = !!(initial?.menuQr || initial?.menuUrl?.trim() || initial?.menuProgram?.trim());
  const hasMedia = mode === 'create' || !!(initial?.photos.length || initial?.note.trim());
  const disabled = busy || !!conflict || (mode === 'edit' && !dirty);

  useEffect(() => {
    const next = snapshot(v) !== baseline.current;
    setDirty(next);
    onDirtyChange?.(next);
  }, [v, onDirtyChange]);

  useEffect(() => {
    if (error || conflict) notices.current?.scrollIntoView({ block: 'nearest' });
  }, [error, conflict]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (disabled) return;
    setBusy(true); setError('');
    try { await onSubmit(v); } catch (x) {
      if (x instanceof FormConflictError) {
        setConflict({ latest: x.latest as RestaurantInput, message: x.message });
      } else setError(message(x));
    } finally { setBusy(false); }
  }

  function loadLatest() {
    if (!conflict) return;
    setV(conflict.latest);
    baseline.current = snapshot(conflict.latest);
    setConflict(null);
    setError('');
  }

  return (
    <form className={`card restaurant-form${mode === 'edit' ? ' is-edit' : ''}`} onSubmit={submit} aria-busy={busy}>
      {mode === 'edit' && <div className="form-sticky-bar">
        {onCancel ? <Button variant="ghost" onClick={onCancel}>取消</Button> : <span />}
        <span className="form-dirty" role="status" aria-live="polite">{busy ? '保存中…' : dirty ? '有未保存修改' : '没有修改'}</span>
        <Button type="submit" disabled={disabled}>{busy ? '保存中…' : '保存'}</Button>
      </div>}
      <div className="form-notices" ref={notices}>
        {conflict && <Notice tone="error">
          {conflict.message}
          <div className="row form-actions">
            <Button variant="soft" onClick={loadLatest}>加载最新内容</Button>
            <Button variant="ghost" onClick={() => setConflict(null)}>保留我的修改</Button>
            {onCancel && <Button variant="ghost" onClick={onCancel}>取消</Button>}
          </div>
        </Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {mergeBrand && <Notice tone="warn">加入品牌「{mergeBrand.name}」后，会和 {mergeBrand.restaurantCount} 家分店共享菜品和菜品评价；同名同规格菜品会合并，重复评价保留最近一次。</Notice>}
      </div>

      <section className="form-section">
        <h2 className="form-section-heading">基本信息</h2>
        <div className="form-section-body">
          <Field label="店名"><input required maxLength={120} value={v.name} onChange={e => set({ name: e.target.value })} /></Field>
          <PlacePicker address={v.address} location={v.location} keyword={v.name} hint={v.wantToVisit ? '待探店建议填写地址，方便下次去找。' : undefined} onChange={p => set({ address: p.address, location: p.location, ...(p.name ? { name: p.name } : {}) })} />
          <Field label="品牌（连锁店可选）" hint="同品牌分店共享菜品和菜品评价；店铺整体评价仍按分店。">
            <input list="brand-options" maxLength={120} value={v.brandName} onChange={e => set({ brandName: e.target.value })} placeholder="不填就是独立小店" />
          </Field>
          <datalist id="brand-options">{brands.map(b => <option key={b.id} value={b.name} />)}</datalist>
          <Field label="人均（元）"><input className="restaurant-budget" inputMode="numeric" maxLength={7} value={v.budget ?? ''} onChange={e => { const t = e.target.value.replace(/[^\d]/g, ''); set({ budget: t ? Number(t) : null }); }} /></Field>
          <Switch checked={v.wantToVisit} onChange={wantToVisit => set({ wantToVisit })} label="还没去过，先记下来" hint="加入待探店；去过后在店铺页点「去过啦」" />
        </div>
      </section>

      <section className="form-section">
        <h2 className="form-section-heading">分类与标签</h2>
        <div className="form-section-body">
          {sceneNames.length > 0 && <div className="tag-group" role="group" aria-label="适合场景">
            <span className="tag-cat">适合场景</span>
            <div className="chips scroll-chips">{sceneNames.map(t => <Chip key={t} on={v.tags.includes(t)} onClick={() => toggleTag(t)}>{t}</Chip>)}</div>
          </div>}
          <TagInput label="其他标签" value={v.tags} onChange={tags => set({ tags })} groups={otherGroups} exclude={sceneNames} />
        </div>
      </section>

      <FormSection title="点餐与菜单" aside="可选" defaultOpen={hasMenu}>
        <QrInput value={v.menuQr ?? null} onChange={menuQr => set({ menuQr })} />
        <Field label="网页菜单链接（可选）"><input type="url" inputMode="url" maxLength={2000} value={v.menuUrl ?? ''} onChange={e => set({ menuUrl: e.target.value })} placeholder="https://" /></Field>
        <Field label="微信小程序链接（可选）"><input maxLength={500} value={v.menuProgram ?? ''} onChange={e => set({ menuProgram: e.target.value })} placeholder="#小程序://..." /></Field>
        <p className="field-hint">二维码只作为点餐资料，不会成为店铺封面。</p>
      </FormSection>

      <FormSection title="照片与备注" defaultOpen={hasMedia}>
        <Field label="备注"><textarea maxLength={4000} value={v.note} onChange={e => set({ note: e.target.value })} /></Field>
        <PhotoStrip ids={v.photos} onRemove={id => set({ photos: v.photos.filter(p => p !== id) })} />
        <PhotoInput onAdd={ids => setV(x => ({ ...x, photos: [...x.photos, ...ids] }))} />
      </FormSection>

      <div className="row form-actions">
        <Button type="submit" disabled={disabled}>{busy ? '保存中…' : submitLabel}</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>取消</Button>}
      </div>
    </form>
  );
}

export function DishForm({ restaurantId, dish, groups, brandName, onDone, onConflict, onCancel }: { restaurantId: string; dish?: Dish; groups: TagGroup[]; brandName?: string; onDone: () => void; onConflict?: () => void; onCancel: () => void }) {
  const [v, setV] = useState<DishInput>({ name: dish?.name ?? '', variant: dish?.variant ?? '', note: dish?.note ?? '', tags: dish?.tags ?? [], photos: dish?.photos ?? [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{ latest: DishInput; message: string } | null>(null);
  const version = useRef(dish?.version ?? 0);
  const [key] = useState(newKey);
  const dishGroups = groups.filter(g => g.category === '口味');
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (dish) await api(`/dishes/${dish.id}`, { method: 'PUT', json: { ...v, version: version.current } });
      else await api('/dishes', { method: 'POST', key, json: { ...v, restaurantId } });
      onDone();
    } catch (x) {
      if (dish && x instanceof ApiError && x.code === 'VERSION_CONFLICT') {
        const latest = await api<Dish>(`/dishes/${dish.id}`).catch(() => null);
        if (latest) {
          version.current = latest.version;
          onConflict?.();
          setConflict({
            latest: { name: latest.name, variant: latest.variant ?? '', note: latest.note, tags: latest.tags, photos: latest.photos },
            message: `其他设备刚修改过这道菜（最新名称：${latest.name}）。可以加载最新内容，或保留你的修改继续保存。`
          });
        } else setError('其他设备刚修改过这道菜，但读取最新内容失败，请取消后刷新页面。');
      } else setError(message(x));
    } finally { setBusy(false); }
  }
  return (
    <form className="card inset" onSubmit={submit}>
      {conflict && <Notice tone="error">
        {conflict.message}
        <div className="row form-actions">
          <Button variant="soft" onClick={() => { setV(conflict.latest); setConflict(null); }}>加载最新内容</Button>
          <Button variant="ghost" onClick={() => setConflict(null)}>保留我的修改</Button>
          <Button variant="ghost" onClick={onCancel}>取消</Button>
        </div>
      </Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {brandName && <p className="field-hint">「{brandName}」同品牌共享菜品：新增或修改会同步到所有分店。</p>}
      <Field label="菜名"><input required maxLength={120} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} /></Field>
      <TagInput label="菜品标签" value={v.tags} onChange={tags => setV({ ...v, tags })} groups={dishGroups} />
      <Field label="备注"><textarea maxLength={4000} value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></Field>
      <PhotoStrip ids={v.photos} onRemove={id => setV({ ...v, photos: v.photos.filter(p => p !== id) })} />
      <PhotoInput onAdd={ids => setV(x => ({ ...x, photos: [...x.photos, ...ids] }))} />
      <div className="row form-actions"><Button type="submit" disabled={busy || !!conflict}>{busy ? '保存中…' : dish ? '保存菜品' : '添加这道菜'}</Button><Button variant="ghost" onClick={onCancel}>取消</Button></div>
    </form>
  );
}

export function OpinionForm({ restaurantId, people, opinions, dish, brandName, onDone, onClear, onConflict, onCancel }: { restaurantId: string; people: Person[]; opinions: Opinion[]; dish?: Dish; brandName?: string; onDone: () => void; onClear: () => void; onConflict: () => void; onCancel: () => void }) {
  const targetId = dish?.id ?? '';
  const active = people.filter(p => !p.archived);
  const initialPersonId = active[0]?.id ?? '';
  const initial = opinions.find(o => o.personId === initialPersonId && (o.dishId ?? '') === targetId);
  const [personId, setPersonId] = useState(initialPersonId);
  const [rating, setRating] = useState<{ feeling: Feeling | null; again: boolean | null }>({ feeling: initial?.feeling ?? null, again: initial?.again ?? null });
  const [note, setNote] = useState(initial?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key] = useState(newKey);
  const pname = active.find(p => p.id === personId)?.name ?? '';
  const existing = opinions.find(o => o.personId === personId && (o.dishId ?? '') === targetId);
  const applyLatest = (pid: string) => {
    const latest = opinions.find(o => o.personId === pid && (o.dishId ?? '') === targetId);
    setRating({ feeling: latest?.feeling ?? null, again: latest?.again ?? null });
    setNote(latest?.note ?? '');
  };
  const changePerson = (pid: string) => { setPersonId(pid); applyLatest(pid); };
  async function clear() {
    if (!existing || !confirm('清除这条评价？')) return;
    setBusy(true); setError('');
    try { await api(`/opinions/${existing.id}`, { method: 'DELETE' }); onClear(); }
    catch (x) { setError(message(x)); } finally { setBusy(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (rating.feeling === null && rating.again === null && !note.trim()) { setError('请至少选择一种感受或写一句评价'); return; }
    setBusy(true); setError('');
    try {
      await api('/opinions', { method: 'POST', key, json: { restaurantId, personId, ...(targetId ? { dishId: targetId } : {}), ...(existing ? { version: existing.version } : {}), ...rating, note: note.trim() } });
      onDone();
    } catch (x) {
      if (x instanceof ApiError && x.code === 'VERSION_CONFLICT') { onConflict(); return; }
      setError(message(x));
    } finally { setBusy(false); }
  }
  return (
    <form className="card inset" onSubmit={submit}>
      {error && <Notice tone="error">{error}</Notice>}
      <Group label="谁的感受">
        <div className="chips">{active.map(p => <Chip key={p.id} on={personId === p.id} onClick={() => changePerson(p.id)}>{p.name}</Chip>)}</div>
      </Group>
      <FeelingPicker name={pname} feeling={rating.feeling} again={rating.again} onChange={setRating} />
      <p className="field-hint">{dish ? (brandName ? `这条菜品评价会同步到「${brandName}」所有分店。` : '') : '店铺整体评价只对这家分店生效。'}</p>
      <Field label="一句话（可选）"><input maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></Field>
      <div className="row form-actions"><Button type="submit" disabled={busy || !personId}>{busy ? '保存中…' : '保存评价'}</Button>{existing && <Button type="button" variant="ghost" disabled={busy} onClick={clear}>清除评价</Button>}<Button variant="ghost" onClick={onCancel}>取消</Button></div>
    </form>
  );
}
