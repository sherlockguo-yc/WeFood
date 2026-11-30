import { useRef, useState, type FormEvent } from 'react';
import { MapPin, ExternalLink, Archive, Pencil, Trash2 } from 'lucide-react';
import { ApiError, api, message, newKey, type Dish, type Meal, type Opinion, type Person, type Restaurant, type TagGroup, type Feeling } from '../api.js';
import { Button, Chip, Field, FeelingIcon, FeelingPicker, Group, Link, LoadState, Notice, PageHead, PhotoInput, PhotoStrip, TagInput, fmtTime, isNegative, isPositive, useLoad, yuan } from '../components/Ui.js';
import { navigate } from '../router.js';

import { PlacePicker } from '../components/PlacePicker.js';
import type { FoodLocation } from '../api.js';

type RestaurantInput = { name: string; address: string; location?: FoodLocation | null; link: string; note: string; tags: string[]; budget: number | null; photos: string[] };
type Overview = { restaurant: Restaurant; dishes: Dish[]; meals: Meal[]; opinions: Opinion[]; people: Person[] };

function RestaurantForm({ initial, groups, submitLabel, onSubmit, onCancel }: { initial?: RestaurantInput; groups: TagGroup[]; submitLabel: string; onSubmit: (v: RestaurantInput) => Promise<void>; onCancel?: () => void }) {
  const [v, setV] = useState<RestaurantInput>(initial ?? { name: '', address: '', link: '', note: '', tags: [], budget: null, photos: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<RestaurantInput>) => setV(x => ({ ...x, ...patch }));
  const sceneNames = groups.find(g => g.category === '场景')?.names ?? [];
  const otherGroups = groups.filter(g => g.category !== '场景');
  const toggleTag = (tag: string) => set({ tags: v.tags.includes(tag) ? v.tags.filter(t => t !== tag) : [...v.tags, tag] });
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(v); } catch (x) { setError(message(x)); } finally { setBusy(false); }
  }
  return (
    <form className="card" onSubmit={submit}>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="店名"><input required maxLength={120} value={v.name} onChange={e => set({ name: e.target.value })} placeholder="例如：巷口小馆（体育西店）" /></Field>
      <PlacePicker address={v.address} location={v.location} keyword={v.name} onChange={p => set({ address: p.address, location: p.location, ...(p.name ? { name: p.name } : {}) })} />
      <Field label="店铺链接（可选）" hint="只保存用于跳转，不会读取链接内容"><input type="url" inputMode="url" maxLength={1500} value={v.link} onChange={e => set({ link: e.target.value })} placeholder="https://" /></Field>
      <Field label="人均（元，可选）"><input inputMode="numeric" value={v.budget ?? ''} onChange={e => { const t = e.target.value.replace(/[^\d]/g, ''); set({ budget: t ? Number(t) : null }); }} /></Field>
      {sceneNames.length > 0 && <Group label="适合场景">
        <div className="chips scroll-chips">{sceneNames.map(t => <Chip key={t} on={v.tags.includes(t)} onClick={() => toggleTag(t)}>{t}</Chip>)}</div>
        <span className="field-hint">可多选，用于“吃什么”的场景筛选；例如聚餐、约会、宵夜。</span>
      </Group>}
      <TagInput label="其他标签" value={v.tags} onChange={tags => set({ tags })} groups={otherGroups} exclude={sceneNames} />
      <Field label="备注"><textarea maxLength={4000} value={v.note} onChange={e => set({ note: e.target.value })} placeholder="排队情况、停车、适合几个人……" /></Field>
      <PhotoStrip ids={v.photos} onRemove={id => set({ photos: v.photos.filter(p => p !== id) })} />
      <PhotoInput onAdd={ids => setV(x => ({ ...x, photos: [...x.photos, ...ids] }))} />
      <div className="row form-actions">
        <Button type="submit" disabled={busy}>{busy ? '保存中…' : submitLabel}</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>取消</Button>}
      </div>
    </form>
  );
}

function DishForm({ restaurantId, dish, groups, onDone, onCancel }: { restaurantId: string; dish?: Dish; groups: TagGroup[]; onDone: () => void; onCancel: () => void }) {
  const [v, setV] = useState({ name: dish?.name ?? '', variant: dish?.variant ?? '', note: dish?.note ?? '', tags: dish?.tags ?? [], photos: dish?.photos ?? [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
        if (latest) version.current = latest.version;
        setError(`其他设备刚修改过这道菜${latest ? `（最新名称：${latest.name}）` : ''}。你的输入仍保留，再次保存将以你的内容为准。`);
      } else setError(message(x));
    } finally { setBusy(false); }
  }
  return (
    <form className="card inset" onSubmit={submit}>
      {error && <Notice tone="error">{error}</Notice>}
      {dish && <p className="muted small">这里只改菜品资料；每个人对这道菜的感受，请到下方“就餐记录”点“改评价”。</p>}
      <Field label="菜名"><input required maxLength={120} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} /></Field>
      <TagInput label="菜品标签" value={v.tags} onChange={tags => setV({ ...v, tags })} groups={dishGroups} />
      <Field label="备注"><textarea maxLength={4000} value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></Field>
      <PhotoStrip ids={v.photos} onRemove={id => setV({ ...v, photos: v.photos.filter(p => p !== id) })} />
      <PhotoInput onAdd={ids => setV(x => ({ ...x, photos: [...x.photos, ...ids] }))} />
      <div className="row form-actions"><Button type="submit" disabled={busy}>{busy ? '保存中…' : dish ? '保存菜品' : '添加这道菜'}</Button><Button variant="ghost" onClick={onCancel}>取消</Button></div>
    </form>
  );
}

function OpinionForm({ restaurantId, people, dishes, onDone, onCancel }: { restaurantId: string; people: Person[]; dishes: Dish[]; onDone: () => void; onCancel: () => void }) {
  const active = people.filter(p => !p.archived);
  const [personId, setPersonId] = useState(active[0]?.id ?? '');
  const [dishId, setDishId] = useState('');
  const [rating, setRating] = useState<{ feeling: Feeling | null; again: boolean | null }>({ feeling: null, again: null });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key] = useState(newKey);
  const pname = active.find(p => p.id === personId)?.name ?? '';
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (rating.feeling === null && rating.again === null && !note.trim()) { setError('请至少选择一种感受或写一句评价'); return; }
    setBusy(true); setError('');
    try {
      await api('/opinions', { method: 'POST', key, json: { restaurantId, personId, ...(dishId ? { dishId } : {}), ...rating, note: note.trim() } });
      onDone();
    } catch (x) { setError(message(x)); } finally { setBusy(false); }
  }
  return (
    <form className="card inset" onSubmit={submit}>
      <p className="muted small">记不清哪天吃的也没关系；会作为“补充评价”出现在下方的就餐记录里。</p>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="谁的感受"><select value={personId} onChange={e => setPersonId(e.target.value)}>{active.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <Field label="评价对象"><select value={dishId} onChange={e => setDishId(e.target.value)}><option value="">整家店</option>{dishes.filter(d => !d.archived).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      <FeelingPicker name={pname} feeling={rating.feeling} again={rating.again} onChange={setRating} />
      <Field label="一句话（可选）"><input maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></Field>
      <div className="row form-actions"><Button type="submit" disabled={busy || !personId}>{busy ? '保存中…' : '保存评价'}</Button><Button variant="ghost" onClick={onCancel}>取消</Button></div>
    </form>
  );
}

export function RestaurantPage({ id }: { id: string }) {
  const ov = useLoad(() => api<Overview>(`/restaurants/${encodeURIComponent(id)}/overview`), [id]);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const [panel, setPanel] = useState<'' | 'edit' | 'dish' | 'opinion' | `dish:${string}`>('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const version = useRef(0);
  const back = new URLSearchParams(location.search).get('from') === 'record' ? '/record' : '/';

  if (!ov.data) return <><PageHead title="店铺" back={back} /><LoadState error={ov.error} onRetry={ov.reload} /></>;
  const { restaurant: r, dishes, meals, opinions, people } = ov.data;
  if (!version.current || version.current < r.version) version.current = r.version;
  const tagGroups = groups.data ?? [];
  const personIndex = new Map([...people].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((p, i) => [p.id, i]));
  const pname = (pid: string) => people.find(p => p.id === pid)?.name ?? '某人';
  const dname = (did?: string) => dishes.find(d => d.id === did)?.name ?? '已删除的菜';
  const latestByPerson = (list: Opinion[]) => {
    const seen = new Map<string, Opinion>();
    for (const o of list) if (!seen.has(o.personId)) seen.set(o.personId, o);
    return [...seen.values()].sort((a, b) => (personIndex.get(a.personId) ?? 999) - (personIndex.get(b.personId) ?? 999));
  };
  const dishOps = (did: string) => opinions.filter(o => o.dishId === did);
  const standalone = opinions.filter(o => !o.mealId);
  const supplement = [...new Set(standalone.map(o => o.dishId ?? ''))].map(did => ({
    key: did || 'all',
    name: did ? dname(did) : '整体',
    ops: latestByPerson(standalone.filter(o => (o.dishId ?? '') === did))
  }));
  const opinionLine = (list: Opinion[]) => {
    const groups = new Map<string, { feeling: Feeling | null; again: boolean | null; names: string[] }>();
    for (const o of [...list].sort((a, b) => (personIndex.get(a.personId) ?? 999) - (personIndex.get(b.personId) ?? 999))) {
      const key = `${o.feeling ?? 'none'}|${o.again}`;
      const existing = groups.get(key);
      if (existing) existing.names.push(pname(o.personId));
      else groups.set(key, { feeling: o.feeling, again: o.again, names: [pname(o.personId)] });
    }
    return [...groups.entries()].map(([key, group], index) => <span className="opinion-group" key={key}>
      {index > 0 && <span className="opinion-sep">·</span>}
      <span>{group.names.join('、')}</span>
      <FeelingIcon feeling={group.feeling} again={group.again} />
    </span>);
  };
  const goodGroups = (() => {
    const groups = new Map<string, { key: string; names: string[]; dishes: string[] }>();
    for (const d of dishes) {
      if (d.archived) continue;
      const latest = latestByPerson(dishOps(d.id));
      if (!latest.some(isPositive) || latest.some(isNegative)) continue;
      const fans = latest.filter(isPositive);
      const key = fans.map(o => o.personId).join('|');
      const existing = groups.get(key);
      if (existing) existing.dishes.push(d.name);
      else groups.set(key, { key, names: fans.map(o => pname(o.personId)), dishes: [d.name] });
    }
    return [...groups.values()].sort((a, b) => b.names.length - a.names.length);
  })();
  const bad = dishes.filter(d => latestByPerson(dishOps(d.id)).some(isNegative));
  const shopOps = latestByPerson(opinions.filter(o => !o.dishId));
  const done = (text: string) => { setPanel(''); setNotice(text); setError(''); ov.reload(); groups.reload(); };

  async function saveRestaurant(v: RestaurantInput) {
    try {
      await api(`/restaurants/${r.id}`, { method: 'PUT', json: { ...v, version: version.current } });
      done('已保存店铺信息');
    } catch (x) {
      if (x instanceof ApiError && x.code === 'VERSION_CONFLICT') {
        const latest = await api<Restaurant>(`/restaurants/${r.id}`).catch(() => null);
        if (latest) version.current = latest.version;
        throw new Error(`其他设备刚修改过这家店${latest ? `（最新店名：${latest.name}）` : ''}。你的输入仍保留，再次保存将以你的内容为准。`);
      }
      throw x;
    }
  }
  async function act(fn: () => Promise<unknown>, ok: string) {
    setError('');
    try { await fn(); done(ok); } catch (x) { setError(message(x)); }
  }

  return (
    <>
      <PageHead title={r.name} back={back} sub={<>{r.archived && <span className="badge">已归档</span>} {r.tags.join(' · ')}</>} />
      {notice && <Notice tone="ok">{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {panel === 'edit' ? (
        <RestaurantForm initial={{ name: r.name, address: r.address, location: r.location ?? null, link: r.link, note: r.note, tags: r.tags, budget: r.budget, photos: r.photos }} groups={tagGroups} submitLabel="保存店铺" onSubmit={saveRestaurant} onCancel={() => setPanel('')} />
      ) : (
        <section className="card">
          {r.address && <p className="meta"><MapPin size={16} aria-hidden />{r.address}</p>}
          {r.location ? <p><Link to={`/?view=map&restaurant=${r.id}`}>在地图上查看这家店</Link></p> : <p className="muted small">还未标记地图位置，可通过编辑补充。</p>}
          {r.budget !== null && <p className="meta">人均约 {r.budget} 元</p>}
          {r.link && <p className="meta"><ExternalLink size={16} aria-hidden /><a href={r.link} target="_blank" rel="noopener noreferrer">打开店铺链接</a></p>}
          {r.note && <p className="note">{r.note}</p>}
          <PhotoStrip ids={r.photos} />
          <div className="row">
            <Button variant="ghost" onClick={() => setPanel('edit')}><Pencil size={16} aria-hidden />编辑</Button>
            {r.archived
              ? <Button variant="ghost" onClick={() => act(() => api(`/restaurants/${r.id}`, { method: 'PUT', json: { archived: false, version: version.current } }), '已恢复这家店')}>恢复</Button>
              : <Button variant="ghost" onClick={() => { if (confirm('归档后不会出现在推荐、新记录和记录列表中；历史保留，可在记录页点“显示已归档记录”找回。确定归档？')) void act(() => api(`/restaurants/${r.id}`, { method: 'DELETE' }), '已归档'); }}><Archive size={16} aria-hidden />归档</Button>}
          </div>
        </section>
      )}

      <section className="card" aria-labelledby="good-title">
        <h2 className="card-title" id="good-title">值得点</h2>
        {goodGroups.length ? <ul className="plain-list">{goodGroups.map(g => <li key={g.key}><strong>{g.dishes.join('、')}</strong><span className="muted small">{g.names.join('、')} 推荐</span></li>)}</ul>
          : <p className="muted small">还没有被评为喜欢、良好或想再吃的菜。</p>}
        {bad.length > 0 && (<>
          <h3 className="sub-title">需要避开</h3>
          <ul className="plain-list avoid-list">{bad.map(d => <li key={d.id}><strong>{d.name}</strong><span className="small">{opinionLine(latestByPerson(dishOps(d.id)).filter(isNegative))}</span></li>)}</ul>
        </>)}
      </section>

      <section className="card" aria-labelledby="feel-title">
        <div className="card-head"><h2 className="card-title" id="feel-title">大家的感受</h2><Button variant="soft" onClick={() => setPanel(panel === 'opinion' ? '' : 'opinion')}>补一条评价</Button></div>
        {panel === 'opinion' && <OpinionForm restaurantId={r.id} people={people} dishes={dishes} onDone={() => done('已保存评价')} onCancel={() => setPanel('')} />}
        {shopOps.length ? <ul className="op-list">{shopOps.map(o => <li key={o.id}><strong>{pname(o.personId)}</strong><FeelingIcon feeling={o.feeling} again={o.again} />{o.note && <span className="muted small"> — {o.note}</span>}</li>)}</ul>
          : <p className="muted small">还没有整体评价。</p>}
      </section>

      <section className="card" aria-labelledby="dish-title">
        <div className="card-head"><h2 className="card-title" id="dish-title">菜品</h2><Button variant="soft" onClick={() => setPanel(panel === 'dish' ? '' : 'dish')}>添加菜品</Button></div>
        {panel === 'dish' && <DishForm restaurantId={r.id} groups={tagGroups} onDone={() => done('已添加菜品')} onCancel={() => setPanel('')} />}
        {dishes.length ? (
          <div>
            {dishes.map(d => {
              if (panel === `dish:${d.id}`) return <DishForm key={d.id} restaurantId={r.id} dish={d} groups={tagGroups} onDone={() => done('已保存菜品')} onCancel={() => setPanel('')} />;
              const ops = latestByPerson(dishOps(d.id));
              return (
                <div className="dish-row" key={d.id}>
                  <div className="list-main">
                    <h3>{d.name}{d.variant && <span className="muted small">（{d.variant}）</span>}{d.archived && <span className="badge">已归档</span>}</h3>
                    {d.tags.length > 0 && <p className="tags-line">{d.tags.join(' · ')}</p>}
                    {d.origin && <details className="small">
                      <summary>菜名来源 · {(d.origin.evidence ?? [d.origin]).length} 个来源 · 非完整菜单</summary>
                      {(d.origin.evidence ?? [d.origin]).map(origin => <p key={origin.url ?? origin.photoId}><a href={origin.url ?? `/api/photos/${origin.photoId}`} target="_blank" rel="noopener noreferrer">{origin.publisher}</a> · {origin.scope === 'branch' ? origin.restaurantName ?? '分店参考' : '品牌参考'} · {origin.publishedAt ?? '发布日期未知'} · 核查于 {origin.checkedAt}{origin.rawName && ` · 原名：${origin.rawName}`}</p>)}
                    </details>}
                    {ops.length > 0 && <p className="small">{opinionLine(ops)}</p>}
                    {ops.some(o => o.note) && <p className="small muted">{ops.filter(o => o.note).map(o => `${pname(o.personId)}：${o.note}`).join(' · ')}</p>}
                    <PhotoStrip ids={d.photos} />
                  </div>
                  <div className="row">
                    <Button variant="ghost" aria-label={`编辑 ${d.name}`} onClick={() => setPanel(`dish:${d.id}`)}><Pencil size={16} aria-hidden /></Button>
                    {!d.archived && <Button variant="ghost" aria-label={`归档 ${d.name}`} onClick={() => { if (confirm(`归档「${d.name}」？历史评价会保留。`)) void act(() => api(`/dishes/${d.id}`, { method: 'DELETE' }), '已归档菜品'); }}><Archive size={16} aria-hidden /></Button>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : <p className="muted small">还没有菜品，记一顿或手动添加。</p>}
      </section>

      <section className="card" aria-labelledby="meal-title">
        <h2 className="card-title" id="meal-title">就餐记录</h2>
        {meals.length ? (
          <ol className="timeline">
            {meals.map(m => {
              const overall = m.opinions.filter(o => !o.dishId);
              const attendees = [...m.people].sort((a, b) => (personIndex.get(a) ?? 999) - (personIndex.get(b) ?? 999)).map(pname).join('、') || '—';
              return (
                <li className="timeline-item" key={m.id}>
                  <div className="meal-head">
                    <div className="meal-meta">
                      <strong>{fmtTime(m.date)}</strong>
                      {m.amount !== null && <span className="muted small">{yuan(m.amount)}</span>}
                    </div>
                    <div className="meal-actions">
                      <Button variant="soft" onClick={() => navigate(`/record/${encodeURIComponent(m.id)}/edit`)}><Pencil size={16} aria-hidden />改评价</Button>
                      <Button variant="ghost" aria-label="删除这次记录" onClick={() => { if (confirm('删除这次就餐记录和其中的评价？')) void act(() => api(`/meals/${m.id}`, { method: 'DELETE' }), '已删除这次记录'); }}><Trash2 size={16} aria-hidden /></Button>
                    </div>
                  </div>
                  <p className="small muted">和 {attendees}</p>
                  <div className="meal-opinions">
                    {m.dishes.map(id => {
                      const ops = m.opinions.filter(o => o.dishId === id);
                      return <div className="meal-opinion" key={id}>
                        <strong>{dname(id)}</strong>
                        <div>
                          {ops.length ? <span className="small">{opinionLine(ops)}</span> : <span className="muted small">还没评价</span>}
                          {ops.some(o => o.note) && <span className="muted small">{ops.filter(o => o.note).map(o => `${pname(o.personId)}：${o.note}`).join(' · ')}</span>}
                        </div>
                      </div>;
                    })}
                    {overall.length > 0 && <div className="meal-opinion">
                      <strong>整体</strong>
                      <div>
                        <span className="small">{opinionLine(overall)}</span>
                        {overall.some(o => o.note) && <span className="muted small">{overall.filter(o => o.note).map(o => `${pname(o.personId)}：${o.note}`).join(' · ')}</span>}
                      </div>
                    </div>}
                  </div>
                  {m.note && <p className="note">{m.note}</p>}
                  <PhotoStrip ids={m.photos} />
                </li>
              );
            })}
          </ol>
        ) : <p className="muted small">还没有按顿记录。</p>}
        {supplement.length > 0 && <div className="meal-supplement">
          <h3 className="sub-title">补充评价</h3>
          <p className="muted small">未关联到某一顿饭，和上面的菜品、整体感受共用同一份评价。</p>
          {supplement.map(g => <div className="meal-opinion" key={g.key}>
            <strong>{g.name}</strong>
            <div>
              <span className="small">{opinionLine(g.ops)}</span>
              {g.ops.some(o => o.note) && <span className="muted small">{g.ops.filter(o => o.note).map(o => `${pname(o.personId)}：${o.note}`).join(' · ')}</span>}
            </div>
          </div>)}
        </div>}
      </section>
      <p className="center"><Link to={back} className="muted small">{back === '/record' ? '返回记录' : '回到首页'}</Link></p>
    </>
  );
}
