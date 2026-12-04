import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type Brand, type Restaurant, type TagGroup } from '../api.js';
import { ConfirmDialog, LoadState, Notice, PageHead, useLoad } from '../components/Ui.js';
import { FormConflictError, RestaurantForm, type RestaurantInput } from './RestaurantForms.js';
import { navigate, setFlash, setNavigationGuard } from '../router.js';

/** 新增与编辑共用同一个整页表单：字段多、带照片和二维码上传，不再原地展开把列表挤走。 */
export function RestaurantEditPage({ id, mode }: { id?: string; mode: 'create' | 'edit' }) {
  const shop = useLoad(() => (id ? api<Restaurant>(`/restaurants/${encodeURIComponent(id)}`) : Promise.resolve(null)), [id]);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const brands = useLoad(() => api<Brand[]>('/brands'), []);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const dirty = useRef(false), bypass = useRef(false), path = useRef(''), version = useRef(0);
  const back = mode === 'create' ? '/shops' : `/restaurants/${encodeURIComponent(id ?? '')}`;
  const handleDirty = useCallback((value: boolean) => { dirty.current = value; }, []);

  useEffect(() => {
    path.current = location.pathname + location.search;
    return setNavigationGuard(to => {
      if (bypass.current || !dirty.current || to === path.current) return true;
      setLeaveTo(to);
      return false;
    });
  }, []);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => { if (!dirty.current) return; event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  if (mode === 'edit' && !shop.data) return <><PageHead title="编辑店铺" back={back} /><LoadState error={shop.error} onRetry={shop.reload} /></>;
  const r = shop.data;
  if (r && (!version.current || version.current < r.version)) version.current = r.version;
  const initial: RestaurantInput | undefined = r ? {
    name: r.name, brandName: r.brandName ?? '', address: r.address, location: r.location ?? null, note: r.note, tags: r.tags,
    budget: r.budget, wantToVisit: r.wantToVisit ?? false, photos: r.photos, menuQr: r.menuQr ?? null, menuUrl: r.menuUrl ?? '', menuProgram: r.menuProgram ?? ''
  } : undefined;

  const leave = () => {
    const to = leaveTo;
    setLeaveTo(null); dirty.current = false;
    if (!to) { navigate(back); return; }
    bypass.current = true; navigate(to); bypass.current = false;
  };
  const cancel = () => { if (dirty.current) { setLeaveTo(back); return; } navigate(back); };

  async function submit(v: RestaurantInput) {
    if (mode === 'create') {
      const created = await api<Restaurant>('/restaurants', { method: 'POST', json: v });
      dirty.current = false; setFlash('已添加店铺');
      navigate(`/restaurants/${encodeURIComponent(created.id)}`);
      return;
    }
    try {
      await api(`/restaurants/${id}`, { method: 'PUT', json: { ...v, version: version.current } });
      dirty.current = false; setFlash('已保存店铺信息');
      navigate(back);
    } catch (x) {
      if (x instanceof ApiError && x.code === 'VERSION_CONFLICT') {
        const latest = await api<Restaurant>(`/restaurants/${id}`).catch(() => null);
        if (latest) {
          version.current = latest.version;
          throw new FormConflictError<RestaurantInput>(`其他设备刚修改过这家店（最新店名：${latest.name}）。可以加载最新内容，或保留你的修改继续保存。`, {
            name: latest.name, brandName: latest.brandName ?? '', address: latest.address, location: latest.location ?? null, note: latest.note,
            tags: latest.tags, budget: latest.budget, wantToVisit: latest.wantToVisit ?? false, photos: latest.photos, menuQr: latest.menuQr ?? null, menuUrl: latest.menuUrl ?? '', menuProgram: latest.menuProgram ?? ''
          });
        }
      }
      throw x;
    }
  }

  return <>
    <PageHead title={mode === 'create' ? '添加店铺' : '编辑店铺'} onBack={cancel}
      sub={r ? <>{r.name}{r.archived && <span className="badge">已归档</span>}{r.wantToVisit && <span className="badge badge-wish">待探店</span>}</> : undefined} />
    {leaveTo !== null && <ConfirmDialog title="放弃修改？" confirmLabel="放弃修改" cancelLabel="继续编辑" onConfirm={leave} onCancel={() => setLeaveTo(null)}>
      这家店的修改还没保存，离开后会丢失。
    </ConfirmDialog>}
    {r?.wantToVisit && !r.address && <Notice tone="info">还没填地址；填好后保存，待探店状态会保留。</Notice>}
    <RestaurantForm mode={mode} initial={initial} groups={groups.data ?? []} brands={brands.data ?? []} submitLabel={mode === 'create' ? '添加店铺' : '保存'} onSubmit={submit} onCancel={cancel} onDirtyChange={handleDirty} />
  </>;
}
