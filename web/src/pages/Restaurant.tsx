import { useMemo, useRef, useState } from 'react';
import { Archive, BadgeCheck, BookmarkPlus, MapPin, MoreHorizontal, Pencil, QrCode, Store, Trash2 } from 'lucide-react';
import { api, message, type Brand, type Dish, type Feeling, type Opinion, type Person, type Restaurant } from '../api.js';
import { BottomSheet, Button, Chip, ConfirmDialog, DishPhotos, FeelingIcon, Lightbox, Link, LoadState, Notice, PageHead, ShopGallery, Toast, copyText, isNegative, isPositive, photoMedium, useLoad } from '../components/Ui.js';
import { OpinionSheet, type OpinionTarget } from '../components/OpinionSheet.js';
import { DishQuickAdd } from './RestaurantForms.js';
import { navigate, takeFlash } from '../router.js';

type Overview = { restaurant: Restaurant; dishes: Dish[]; opinions: Opinion[]; people: Person[] };

export function RestaurantPage({ id }: { id: string }) {
  const ov = useLoad(() => api<Overview>(`/restaurants/${encodeURIComponent(id)}/overview`), [id]);
  const brands = useLoad(() => api<Brand[]>('/brands'), []);
  const [sheet, setSheet] = useState<OpinionTarget | null>(null);
  const [menu, setMenu] = useState(false), [dishMenu, setDishMenu] = useState<Dish | null>(null);
  const [confirm, setConfirm] = useState<null | 'archive' | 'destroy' | { dish: Dish }>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(() => { const flash = takeFlash(); return flash ? { text: flash } : null; });
  const [lightbox, setLightbox] = useState<{ items: { src: string; alt: string }[]; start: number } | null>(null);
  const [dishFilter, setDishFilter] = useState('all');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const version = useRef(0);
  const openPhotos = (ids: string[], name: string, start = 0) => setLightbox({
    items: ids.map((photoId, index) => ({ src: photoMedium(photoId), alt: `${name} 照片 ${index + 1}` })),
    start
  });

  const derived = useMemo(() => {
    const data = ov.data;
    if (!data) return null;
    const { restaurant: r, dishes, opinions, people } = data;
    const personIndex = new Map(people.map((p, i) => [p.id, i]));
    const pname = (pid: string) => people.find(p => p.id === pid)?.name ?? '某人';
    const latestByPerson = (list: Opinion[]) => {
      const seen = new Map<string, Opinion>();
      for (const o of list) if (!seen.has(o.personId)) seen.set(o.personId, o);
      return [...seen.values()].sort((a, b) => (personIndex.get(a.personId) ?? 999) - (personIndex.get(b.personId) ?? 999));
    };
    const dishOps = (did: string) => opinions.filter(o => o.dishId === did);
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
    const activePeople = people.filter(p => !p.archived);
    const activePersonIds = new Set(activePeople.map(p => p.id));
    const shopParticipants = new Set(opinions.map(o => o.personId));
    const dishRank = (dish: Dish) => {
      const ops = latestByPerson(dishOps(dish.id)).filter(o => activePersonIds.has(o.personId));
      return { hearts: ops.filter(o => o.feeling === 'like').length, positives: ops.filter(o => isPositive(o) && !isNegative(o)).length, negatives: ops.filter(isNegative).length };
    };
    const sortedDishes = [...dishes].sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      const A = dishRank(a), B = dishRank(b);
      return (B.hearts - A.hearts) || (B.positives - A.positives) || (A.negatives - B.negatives) || a.name.localeCompare(b.name, 'zh-CN');
    });
    const goodGroups = (() => {
      const groups = new Map<string, { key: string; names: string[]; dishes: string[] }>();
      for (const d of sortedDishes) {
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
    const bad = sortedDishes.filter(d => latestByPerson(dishOps(d.id)).some(isNegative));
    const shopOps = latestByPerson(opinions.filter(o => !o.dishId));
    const unratedOf = (dish: Dish) => activePeople.filter(p => shopParticipants.has(p.id) && !dishOps(dish.id).some(o => o.personId === p.id));
    const visibleDishes = sortedDishes.filter(d => dishFilter === 'all' ? true : dishFilter === 'unrated' ? unratedOf(d).length > 0 : dishOps(d.id).some(o => o.personId === dishFilter));
    return { r, opinions, people, activePeople, sortedDishes, visibleDishes, goodGroups, bad, shopOps, opinionLine, latestByPerson, dishOps, unratedOf };
  }, [ov.data, dishFilter]);

  if (!ov.data || !derived) return <><PageHead title="店铺" back="/shops" /><LoadState error={ov.error} onRetry={ov.reload} /></>;
  const { r, opinions, people, activePeople, visibleDishes, goodGroups, bad, shopOps, opinionLine, latestByPerson, dishOps, unratedOf } = derived;
  if (!version.current || version.current < r.version) version.current = r.version;
  const brand = brands.data?.find(b => b.id === r.brandId || (!r.brandId && r.brandName && b.name === r.brandName));

  const patchRestaurant = (patch: Partial<Restaurant>) => ov.patch(d => ({ ...d, restaurant: { ...d.restaurant, ...patch } }));
  const applyOpinions = (saved: Opinion[]) => ov.patch(d => {
    const next = [...d.opinions];
    for (const rec of saved) {
      const index = next.findIndex(o => o.id === rec.id || (o.personId === rec.personId && (o.dishId ?? '') === (rec.dishId ?? '')));
      if (index >= 0) next[index] = rec; else next.push(rec);
    }
    return { ...d, opinions: next };
  });
  async function act(fn: () => Promise<unknown>, ok: string, undo?: () => void) {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); setToast({ text: ok, undo }); }
    catch (x) { setError(message(x)); }
    finally { setBusy(false); }
  }
  const putRestaurant = (patch: Record<string, unknown>) => api<Restaurant>(`/restaurants/${r.id}`, { method: 'PUT', json: { ...patch, version: version.current } });
  /** 归档会递增版本号，恢复前先取最新版本，避免用旧版本号保存被拒。 */
  const putRestaurantFresh = async (patch: Record<string, unknown>) => {
    const latest = await api<Restaurant>(`/restaurants/${r.id}`);
    const rec = await api<Restaurant>(`/restaurants/${r.id}`, { method: 'PUT', json: { ...patch, version: latest.version } });
    version.current = rec.version;
    return rec;
  };
  const restoreShop = () => void act(async () => { await putRestaurantFresh({ archived: false }); patchRestaurant({ archived: false }); }, '已恢复这家店');
  const archiveShop = () => void act(async () => { await api(`/restaurants/${r.id}`, { method: 'DELETE' }); patchRestaurant({ archived: true }); }, '已归档这家店', () => void act(async () => { await putRestaurantFresh({ archived: false }); patchRestaurant({ archived: false }); }, '已恢复'));
  const markVisited = () => void act(async () => { const rec = await putRestaurant({ wantToVisit: false }); version.current = rec.version; patchRestaurant({ wantToVisit: false }); }, '已标记为吃过');
  const markWantToVisit = () => void act(async () => { const rec = await putRestaurant({ wantToVisit: true }); version.current = rec.version; patchRestaurant({ wantToVisit: true }); }, '已改为待探店');
  const destroyShop = async () => {
    setBusy(true); setError('');
    try { await api(`/restaurants/${r.id}/permanent`, { method: 'DELETE' }); navigate('/shops'); }
    catch (x) { setError(message(x)); setBusy(false); }
  };
  const archiveDish = (dish: Dish) => void act(async () => { await api(`/dishes/${dish.id}`, { method: 'DELETE' }); ov.patch(d => ({ ...d, dishes: d.dishes.map(x => x.id === dish.id ? { ...x, archived: true } : x) })); }, `已归档「${dish.name}」`, () => void act(async () => {
    const latest = await api<Dish>(`/dishes/${dish.id}`);
    await api(`/dishes/${dish.id}`, { method: 'PUT', json: { archived: false, version: latest.version } });
    ov.patch(d => ({ ...d, dishes: d.dishes.map(x => x.id === dish.id ? { ...x, archived: false } : x) }));
  }, '已恢复'));
  const menuHost = r.menuUrl ? (() => { try { return new URL(r.menuUrl, location.origin).hostname; } catch { return ''; } })() : '';
  const isMeituanMenu = /(^|\.)meituan\.com$/i.test(menuHost);
  const isSqbeMenu = /(^|\.)sqbe\.cn$/i.test(menuHost);
  const iosSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|MicroMessenger|MQQBrowser/i.test(navigator.userAgent);
  const menuDirectOpen = isMeituanMenu ? /MicroMessenger|Meituan|Dianping/i.test(navigator.userAgent) : isSqbeMenu ? iosSafari : true;
  const meituanAppUrl = r.menuUrl ? `imeituan://www.meituan.com/web?notitlebar=1&url=${encodeURIComponent(r.menuUrl)}` : '';

  return <>
    <PageHead title={r.name} back="/shops"
      sub={(r.archived || r.wantToVisit || r.tags.length > 0) && <span className="page-sub-row">{r.archived && <span className="badge">已归档</span>}{r.wantToVisit && <span className="badge badge-wish">待探店</span>}{r.tags.length > 0 && <span className="page-sub-tags">{r.tags.join(' · ')}</span>}</span>}
      action={<button type="button" className="page-more" aria-label="更多操作" onClick={() => setMenu(true)}><MoreHorizontal size={18} aria-hidden /></button>} />
    {error && <Notice tone="error">{error}</Notice>}

    <section className="card">
      <ShopGallery ids={r.photos} name={r.name} onOpen={index => openPhotos(r.photos, r.name, index)} />
      {r.address && <p className="meta"><MapPin size={16} aria-hidden />{r.location
        ? <Link to={`/restaurants/${r.id}/map`} className="address-link" label={`在地图上查看：${r.address}`}>{r.address}</Link>
        : r.address}</p>}
      {r.brandName && <p className="meta"><Store size={16} aria-hidden />品牌 · {r.brandName}{brand && brand.restaurantCount > 1 && <span className="badge">连锁 · {brand.restaurantCount} 家</span>}</p>}
      {r.budget !== null && <p className="meta">人均约 {r.budget} 元</p>}
      {r.note && <p className="note">{r.note}</p>}
      {(r.menuQr || r.menuUrl || r.menuProgram) && <details className="order-menu">
        <summary><QrCode size={16} aria-hidden /><span>点餐码</span></summary>
        <div className="order-menu-body">
          {r.menuQr && <img className="order-qr" src={photoMedium(r.menuQr)} alt="点餐二维码" />}
          <div className="order-menu-actions">
            {r.menuProgram ? <>
              <Button variant="soft" onClick={async () => setToast({ text: await copyText(r.menuProgram!) ? '已复制小程序链接，请到微信聊天中粘贴打开' : '复制失败，请用微信扫码' })}>复制小程序链接</Button>
              {r.menuQr && <a className="btn btn-ghost" href={photoMedium(r.menuQr)} download={`${r.name}-点餐二维码.jpg`}>保存二维码</a>}
            </> : <>
              {r.menuUrl && (menuDirectOpen
                ? <a className="btn btn-soft" href={r.menuUrl} target="_blank" rel="noopener noreferrer">打开点餐菜单</a>
                : isMeituanMenu ? <a className="btn btn-soft" href={meituanAppUrl}>在美团中打开菜单</a> : null)}
              {r.menuUrl && <Button variant="ghost" onClick={async () => setToast({ text: await copyText(r.menuUrl!) ? '已复制菜单链接，请到微信聊天中粘贴打开' : '复制失败，请保存二维码后用微信/美团扫码' })}>复制链接</Button>}
              {r.menuQr && <a className="btn btn-ghost" href={photoMedium(r.menuQr)} download={`${r.name}-点餐二维码.jpg`}>保存二维码</a>}
            </>}
          </div>
          <p className="muted small">{r.menuProgram ? '这是微信小程序链接，浏览器不能直接打开；请用微信扫一扫或长按下方二维码识别。' : menuDirectOpen ? '点餐页可能需要在对应 App 中登录；打不开时请复制链接或保存二维码。' : isSqbeMenu ? '收钱吧菜单会按环境分流。微信内请长按二维码识别；iPhone Safari 可直接打开；Android/桌面会跳收钱吧官网。' : '微信不能把网页链接直接传给扫一扫。请点“在美团中打开菜单”，或复制链接到微信聊天中打开；也可以保存二维码用另一台手机扫描。'}</p>
        </div>
      </details>}
    </section>

    {(shopOps.length > 0 || (!r.archived && !r.wantToVisit)) && <section className="card shop-review" aria-labelledby="shop-review-title">
      <div className="card-head">
        <h2 className="card-title" id="shop-review-title">店铺评价</h2>
        {!r.archived && !r.wantToVisit && <Button variant="ghost" onClick={() => setSheet({ kind: 'shop' })}>{shopOps.length ? '修改' : '评价店铺'}</Button>}
      </div>
      {shopOps.length ? <>
        <p className="small">{opinionLine(shopOps)}</p>
        {shopOps.some(o => o.note) && <ul className="opinion-notes">
          {shopOps.filter(o => o.note).map(o => <li key={o.id}>{people.find(p => p.id === o.personId)?.name ?? '某人'}：{o.note}</li>)}
        </ul>}
      </> : <p className="muted small">还没有店铺评价。</p>}
    </section>}

    <section className="card dish-card" aria-labelledby="dish-title">
      <div className="card-head"><h2 className="card-title" id="dish-title">菜品评价</h2><Button variant="soft" onClick={() => setAdding(x => !x)} aria-expanded={adding}>{adding ? '收起' : '添加菜品'}</Button></div>
      {adding && <DishQuickAdd restaurantId={r.id} brandName={r.brandName} onCancel={() => setAdding(false)}
        onDone={dish => { ov.patch(d => ({ ...d, dishes: d.dishes.some(x => x.id === dish.id) ? d.dishes : [...d.dishes, dish] })); setAdding(false); setToast({ text: `已添加「${dish.name}」` }); }} />}
      {(goodGroups.length > 0 || bad.length > 0) && <div className="summary-block">
        {goodGroups.length > 0 && <div className="summary-row"><strong>值得点</strong><span className="muted">{goodGroups.map(g => g.dishes.join('、')).join('、')}</span></div>}
        {bad.length > 0 && <div className="summary-row"><strong>需要避开</strong><span className="muted">{bad.map(d => d.name).join('、')}</span></div>}
      </div>}
      <div className="chips scroll-chips dish-filters" role="group" aria-label="筛选菜品">
        <Chip on={dishFilter === 'all'} onClick={() => setDishFilter('all')}>全部</Chip>
        <Chip on={dishFilter === 'unrated'} onClick={() => setDishFilter('unrated')}>未评</Chip>
        {activePeople.map(p => <Chip key={p.id} on={dishFilter === p.id} onClick={() => setDishFilter(p.id)}>{p.name}评过</Chip>)}
      </div>
      {visibleDishes.length ? (
        <div>
          {visibleDishes.map(d => {
            const ops = latestByPerson(dishOps(d.id));
            const unrated = unratedOf(d);
            const bothLike = !d.archived && activePeople.length === 2 && ops.filter(o => o.feeling === 'like').length === 2;
            return (
              <div className="dish-row" key={d.id}>
                <div className="dish-top">
                  <div className="dish-name">
                    <h3>{d.name}{d.variant && <span className="muted small">（{d.variant}）</span>}{d.archived && <span className="badge">已归档</span>}{bothLike && <span className="badge">两人都喜欢</span>}{!d.archived && unrated.length > 0 && <span className="badge unrated-badge" title={unrated.map(p => p.name).join('、')}>未评 {unrated.length}</span>}</h3>
                  </div>
                  <div className="dish-actions">
                    {!d.archived && <button type="button" className="dish-rate" onClick={() => setSheet({ kind: 'dish', dish: d })}>评价</button>}
                    <button type="button" className="page-more" aria-label={`${d.name} 的更多操作`} onClick={() => setDishMenu(d)}><MoreHorizontal size={16} aria-hidden /></button>
                  </div>
                </div>
                <DishPhotos ids={d.photos} name={d.name} onOpen={index => openPhotos(d.photos, d.name, index)} />
                <div className="dish-content">
                  {d.tags.length > 0 && <p className="tags-line">{d.tags.join(' · ')}</p>}
                  {d.origin && <details className="small">
                    <summary>菜名来源 · {(d.origin.evidence ?? [d.origin]).length} 个来源</summary>
                    {(d.origin.evidence ?? [d.origin]).map(origin => <p key={origin.url ?? origin.photoId}><a href={origin.url ?? `/api/photos/${origin.photoId}`} target="_blank" rel="noopener noreferrer">{origin.publisher}</a> · {origin.scope === 'branch' ? origin.restaurantName ?? '分店参考' : '品牌参考'} · {origin.publishedAt ?? '发布日期未知'} · 核查于 {origin.checkedAt}{origin.rawName && ` · 原名：${origin.rawName}`}</p>)}
                  </details>}
                  {ops.length > 0 && <p className="small">{opinionLine(ops)}</p>}
                  {ops.some(o => o.note) && <ul className="dish-notes">{ops.filter(o => o.note).map(o => <li key={o.id}>{people.find(p => p.id === o.personId)?.name ?? '某人'}：{o.note}</li>)}</ul>}
                </div>
              </div>
            );
          })}
        </div>
      ) : <p className="muted small">{derived.sortedDishes.length ? '这个筛选下没有菜品。' : '还没有菜品。'}</p>}
    </section>

    <OpinionSheet open={!!sheet} target={sheet} restaurantId={r.id} people={people} opinions={opinions} brandName={r.brandName} onClose={() => setSheet(null)}
      onSaved={saved => { applyOpinions(saved); setSheet(null); setToast({ text: saved.length > 1 ? `已保存 ${saved.length} 个人的评价` : '已保存评价' }); }}
      onCleared={removedId => { ov.patch(d => ({ ...d, opinions: d.opinions.filter(o => o.id !== removedId) })); setSheet(null); setToast({ text: '已清除评价' }); }} />

    <BottomSheet open={menu} onClose={() => setMenu(false)} title="这家店" label="店铺操作">
      <ul className="action-list">
        <li><button type="button" className="action-item" onClick={() => { setMenu(false); navigate(`/restaurants/${encodeURIComponent(r.id)}/edit`); }}><Pencil size={18} aria-hidden />编辑店铺</button></li>
        {!r.archived && r.wantToVisit && <li><button type="button" className="action-item" onClick={() => { setMenu(false); markVisited(); }}><BadgeCheck size={18} aria-hidden />标记已吃过</button></li>}
        {!r.archived && !r.wantToVisit && <li><button type="button" className="action-item" onClick={() => { setMenu(false); markWantToVisit(); }}><BookmarkPlus size={18} aria-hidden />改为待探店</button></li>}
        {!r.archived && <li><button type="button" className="action-item" onClick={() => { setMenu(false); setConfirm('archive'); }}><Archive size={18} aria-hidden />归档</button></li>}
        {r.archived && <li><button type="button" className="action-item" onClick={() => { setMenu(false); restoreShop(); }}>恢复</button></li>}
        {r.archived && <li><button type="button" className="action-item is-danger" onClick={() => { setMenu(false); setConfirm('destroy'); }}><Trash2 size={18} aria-hidden />彻底删除</button></li>}
      </ul>
    </BottomSheet>

    <BottomSheet open={!!dishMenu} onClose={() => setDishMenu(null)} title={dishMenu?.name} label="菜品操作">
      {dishMenu && <ul className="action-list">
        <li><button type="button" className="action-item" onClick={() => { const dish = dishMenu; setDishMenu(null); navigate(`/restaurants/${encodeURIComponent(r.id)}/dishes/${encodeURIComponent(dish.id)}/edit`); }}><Pencil size={18} aria-hidden />编辑菜品</button></li>
        {!dishMenu.archived && <li><button type="button" className="action-item" onClick={() => { setConfirm({ dish: dishMenu }); setDishMenu(null); }}><Archive size={18} aria-hidden />归档</button></li>}
      </ul>}
    </BottomSheet>

    {confirm === 'archive' && <ConfirmDialog title="归档这家店？" confirmLabel="归档" cancelLabel="取消" onConfirm={() => { setConfirm(null); archiveShop(); }} onCancel={() => setConfirm(null)}>
      归档后不再出现在推荐和地图里，历史评价保留；可以在提示里撤销。
    </ConfirmDialog>}
    {confirm === 'destroy' && <ConfirmDialog title={`彻底删除「${r.name}」？`} confirmLabel="彻底删除" cancelLabel="取消" danger onConfirm={() => { setConfirm(null); void destroyShop(); }} onCancel={() => setConfirm(null)}>
      店铺、菜品和相关评价都会删除，无法恢复。
    </ConfirmDialog>}
    {confirm && typeof confirm === 'object' && <ConfirmDialog title={`归档「${confirm.dish.name}」？`} confirmLabel="归档" cancelLabel="取消" onConfirm={() => { const dish = confirm.dish; setConfirm(null); archiveDish(dish); }} onCancel={() => setConfirm(null)}>
      归档后这道菜不再出现在评价列表里，历史评价保留；可以在提示里撤销。
    </ConfirmDialog>}

    {lightbox && <Lightbox items={lightbox.items} start={lightbox.start} onClose={() => setLightbox(null)} />}
    {toast && <Toast message={toast.text} action={toast.undo ? { label: '撤销', onClick: toast.undo } : undefined} onDismiss={() => setToast(null)} />}
  </>;
}
