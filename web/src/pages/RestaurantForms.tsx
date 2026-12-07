import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { brandNameKey, suggestBrandName } from '../../../shared/brands.js';
import { ApiError, api, message, newKey, type Brand, type Dish, type TagGroup } from '../api.js';
import type { FoodLocation } from '../api.js';
import { Button, Chip, Field, Notice, PhotoInput, PhotoStrip, QrInput, Switch, TagInput, useLoad } from '../components/Ui.js';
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

export function RestaurantForm({ initial, groups, brands, submitLabel = '保存', onSubmit, onCancel, mode = 'create', onDirtyChange, onChange, extra }: { initial?: RestaurantInput; groups: TagGroup[]; brands: Brand[]; submitLabel?: string; onSubmit: (v: RestaurantInput) => Promise<void>; onCancel?: () => void; mode?: 'create' | 'edit'; onDirtyChange?: (dirty: boolean) => void; onChange?: (v: RestaurantInput) => void; extra?: ReactNode }) {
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
  const brandSuggestion = !v.brandName.trim() && v.name.trim() ? suggestBrandName(v.name, brands) : null;
  const brandChanged = brandNameKey(v.brandName) !== brandNameKey(initial?.brandName ?? '');
  const mergeBrand = matchedBrand && brandChanged && matchedBrand.restaurantCount > 0 ? matchedBrand : undefined;
  const hasMenu = !!(initial?.menuQr || initial?.menuUrl?.trim() || initial?.menuProgram?.trim());
  const hasBrandOrTags = !!(initial?.brandName?.trim() || initial?.tags.length);
  const disabled = busy || !!conflict || (mode === 'edit' && !dirty);

  useEffect(() => {
    const next = snapshot(v) !== baseline.current;
    setDirty(next);
    onDirtyChange?.(next);
  }, [v, onDirtyChange]);

  /** 草稿页需要跟着表单值一起保存菜品和评价；用 ref 存回调，避免父组件每次渲染都重新触发。 */
  const changeRef = useRef(onChange); changeRef.current = onChange;
  useEffect(() => { changeRef.current?.(v); }, [v]);

  useEffect(() => {
    if (error || conflict) notices.current?.scrollIntoView({ block: 'nearest' });
  }, [error, conflict]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (disabled) return;
    setBusy(true); setError('');
    try { await onSubmit(v); } catch (x) {
      if (x instanceof FormConflictError) setConflict({ latest: x.latest as RestaurantInput, message: x.message });
      else setError(message(x));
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
      {/* 保存只保留吸顶这一处，滚动到任何位置都能保存。 */}
      <div className="form-sticky-bar">
        {onCancel ? <Button variant="ghost" onClick={onCancel}>取消</Button> : <span />}
        <span className="form-dirty" role="status" aria-live="polite">{busy ? '保存中…' : dirty ? '有未保存修改' : mode === 'edit' ? '没有修改' : '填好店名就能保存'}</span>
        <Button type="submit" disabled={disabled}>{busy ? '保存中…' : submitLabel}</Button>
      </div>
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
        {mergeBrand && <Notice tone="warn">加入品牌「{mergeBrand.name}」后，会和 {mergeBrand.restaurantCount} 家分店共享菜品和菜品评价；同名菜品会合并，重复评价保留最近一次。</Notice>}
      </div>

      <section className="form-section">
        <h2 className="form-section-heading">照片</h2>
        <PhotoStrip ids={v.photos} onRemove={id => set({ photos: v.photos.filter(p => p !== id) })} />
        <PhotoInput onAdd={ids => setV(x => ({ ...x, photos: [...x.photos, ...ids] }))} />
      </section>

      <section className="form-section">
        <h2 className="form-section-heading">基本信息</h2>
        <div className="form-section-body">
          <Field label="店名"><input required maxLength={120} value={v.name} onChange={e => set({ name: e.target.value })} /></Field>
          <PlacePicker address={v.address} location={v.location} keyword={v.name} hint={v.wantToVisit ? '待探店建议填写地址，方便下次去找。' : undefined} onChange={p => set({ address: p.address, location: p.location, ...(p.name ? { name: p.name } : {}) })} />
          {!v.wantToVisit && <Field label="人均（元）"><input className="restaurant-budget" inputMode="numeric" maxLength={7} value={v.budget ?? ''} onChange={e => { const t = e.target.value.replace(/[^\d]/g, ''); set({ budget: t ? Number(t) : null }); }} /></Field>}
          <Switch checked={v.wantToVisit} onChange={wantToVisit => set({ wantToVisit, ...(wantToVisit ? { budget: null } : {}) })} label="还没去过" hint="加入待探店" />
        </div>
      </section>

      <FormSection title="品牌与分类标签" aside="可选" defaultOpen={mode === 'edit' && hasBrandOrTags}>
        <Field label="品牌（可选）">
          <input list="brand-options" maxLength={120} value={v.brandName} onChange={e => set({ brandName: e.target.value })} />
        </Field>
        {brandSuggestion && <p className="muted small brand-suggestion">
          可能是{brandSuggestion.restaurantCount > 1 ? '连锁品牌' : '品牌'}「{brandSuggestion.name}」，已有 {brandSuggestion.restaurantCount} 家分店
          <button type="button" className="link-btn" onClick={() => set({ brandName: brandSuggestion.name })}>使用这个品牌</button>
        </p>}
        <datalist id="brand-options">{brands.map(b => <option key={b.id} value={b.name} />)}</datalist>
        {sceneNames.length > 0 && <div className="tag-group" role="group" aria-label="适合场景">
          <span className="tag-cat">适合场景</span>
          <div className="chips scroll-chips">{sceneNames.map(t => <Chip key={t} on={v.tags.includes(t)} onClick={() => toggleTag(t)}>{t}</Chip>)}</div>
        </div>}
        <TagInput label="其他标签" value={v.tags} onChange={tags => set({ tags })} groups={otherGroups} exclude={sceneNames} />
      </FormSection>

      <FormSection title="点餐码" aside="可选" defaultOpen={hasMenu}>
        <QrInput value={v.menuQr ?? null} onChange={menuQr => set({ menuQr })} />
        <Field label="网页菜单链接（可选）"><input type="url" inputMode="url" maxLength={2000} value={v.menuUrl ?? ''} onChange={e => set({ menuUrl: e.target.value })} placeholder="https://" /></Field>
        <Field label="微信小程序链接（可选）"><input maxLength={500} value={v.menuProgram ?? ''} onChange={e => set({ menuProgram: e.target.value })} placeholder="#小程序://..." /></Field>
        <p className="field-hint">二维码只作为点餐资料，不会成为店铺封面。</p>
      </FormSection>

      <FormSection title="备注" aside="可选" defaultOpen={mode === 'create' || !!initial?.note.trim()}>
        <Field label="备注"><textarea maxLength={4000} value={v.note} onChange={e => set({ note: e.target.value })} /></Field>
      </FormSection>
      {extra}
    </form>
  );
}

/** 紧凑添加：常见情况只填菜名，标签、备注、照片折叠在后面，避免把列表挤出屏幕。 */
export function DishQuickAdd({ restaurantId, brandName, onDone, onCancel }: { restaurantId: string; brandName?: string; onDone: (dish: Dish) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [more, setMore] = useState(false);
  const [tags, setTags] = useState<string[]>([]), [note, setNote] = useState(''), [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [key] = useState(newKey);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true); setError('');
    try {
      onDone(await api<Dish>('/dishes', { method: 'POST', key, json: { name: name.trim(), restaurantId, note: note.trim(), tags, photos } }));
    } catch (x) { setError(message(x)); }
    finally { setBusy(false); }
  }
  return (
    <form className="compact-add" onSubmit={submit}>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="inline-add">
        <input aria-label="菜名" required maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="菜名" />
      </div>
      <div className="row">
        <Button type="submit" disabled={busy || !name.trim()}>{busy ? '添加中…' : '添加这道菜'}</Button>
        <Button variant="ghost" onClick={() => setMore(x => !x)} aria-expanded={more}>{more ? '收起更多' : '标签、备注、照片'}</Button>
        <Button variant="ghost" onClick={onCancel}>取消</Button>
      </div>
      {brandName && <p className="field-hint">「{brandName}」同品牌共享菜品：新增会同步到所有分店。</p>}
      {more && <>
        <TagInput label="菜品标签" value={tags} onChange={setTags} groups={(groups.data ?? []).filter(g => g.category === '口味')} />
        <Field label="备注"><textarea maxLength={4000} value={note} onChange={e => setNote(e.target.value)} /></Field>
        <PhotoStrip ids={photos} onRemove={id => setPhotos(x => x.filter(p => p !== id))} />
        <PhotoInput onAdd={ids => setPhotos(x => [...x, ...ids])} />
      </>}
    </form>
  );
}

export function DishForm({ restaurantId, dish, groups, brandName, onDone, onConflict, onCancel }: { restaurantId: string; dish?: Dish; groups: TagGroup[]; brandName?: string; onDone: (dish: Dish) => void; onConflict?: () => void; onCancel: () => void }) {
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
      onDone(dish
        ? await api<Dish>(`/dishes/${dish.id}`, { method: 'PUT', json: { ...v, version: version.current } })
        : await api<Dish>('/dishes', { method: 'POST', key, json: { ...v, restaurantId } }));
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
    <form className="card restaurant-form" onSubmit={submit}>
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
      <PhotoStrip ids={v.photos} onRemove={id => setV({ ...v, photos: v.photos.filter(p => p !== id) })} />
      <PhotoInput onAdd={ids => setV(x => ({ ...x, photos: [...x.photos, ...ids] }))} />
      <Field label="菜名"><input required maxLength={120} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} /></Field>
      <TagInput label="菜品标签" value={v.tags} onChange={tags => setV({ ...v, tags })} groups={dishGroups} />
      <Field label="备注"><textarea maxLength={4000} value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></Field>
      <div className="row form-actions dish-form-actions">
        <Button variant="ghost" onClick={onCancel}>取消</Button>
        <Button type="submit" disabled={busy || !!conflict}>{busy ? '保存中…' : '保存菜品'}</Button>
      </div>
    </form>
  );
}
