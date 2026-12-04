import { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, Archive, BadgeCheck, BookmarkPlus, Pencil, QrCode, Store, Trash2 } from 'lucide-react';
import { ApiError, api, message, type Brand, type Dish, type Opinion, type Person, type Restaurant, type TagGroup, type Feeling } from '../api.js';
import { Button, ConfirmDialog, CoverImage, FeelingIcon, Link, LoadState, Notice, PageHead, PhotoStrip, copyText, isNegative, isPositive, photoMedium, photoThumb, useLoad } from '../components/Ui.js';
import { navigate, setNavigationGuard } from '../router.js';
import { DishForm, FormConflictError, OpinionForm, RestaurantForm, type RestaurantInput } from './RestaurantForms.js';

type Overview = { restaurant: Restaurant; dishes: Dish[]; opinions: Opinion[]; people: Person[] };

export function RestaurantPage({ id }: { id: string }) {
  const ov = useLoad(() => api<Overview>(`/restaurants/${encodeURIComponent(id)}/overview`), [id]);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const brands = useLoad(() => api<Brand[]>('/brands'), []);
  const [panel, setPanel] = useState<'' | 'edit' | 'dish' | 'opinion' | `dish:${string}` | `opinion:${string}`>(() => new URLSearchParams(location.search).get('edit') === '1' ? 'edit' : '');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const editDirty = useRef(false);
  const bypass = useRef(false);
  const editPath = useRef('');
  const handleDirty = useCallback((dirty: boolean) => { editDirty.current = dirty; }, []);
  const menuSupported = /MicroMessenger|Meituan|Dianping/i.test(navigator.userAgent);
  const version = useRef(0);
  const back = '/shops';

  useEffect(() => {
    if (panel !== 'edit') return;
    editPath.current = location.pathname + location.search;
    return setNavigationGuard(to => {
      if (bypass.current || !editDirty.current || to === editPath.current) return true;
      setLeaveTo(to);
      return false;
    });
  }, [panel]);

  useEffect(() => {
    if (panel !== 'edit') return;
    const handler = (event: BeforeUnloadEvent) => {
      if (!editDirty.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [panel]);

  if (!ov.data) return <><PageHead title="店铺" back={back} /><LoadState error={ov.error} onRetry={ov.reload} /></>;
  const { restaurant: r, dishes, opinions, people } = ov.data;
  const menuHost = r.menuUrl ? (() => { try { return new URL(r.menuUrl, location.origin).hostname; } catch { return ''; } })() : '';
  const isMeituanMenu = /(^|\.)meituan\.com$/i.test(menuHost);
  const isSqbeMenu = /(^|\.)sqbe\.cn$/i.test(menuHost);
  const iosSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|MicroMessenger|MQQBrowser/i.test(navigator.userAgent);
  const menuDirectOpen = isMeituanMenu ? menuSupported : isSqbeMenu ? iosSafari : true;
  const meituanAppUrl = r.menuUrl ? `imeituan://www.meituan.com/web?notitlebar=1&url=${encodeURIComponent(r.menuUrl)}` : '';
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
  const dishRank = (dish: Dish) => {
    const ops = latestByPerson(dishOps(dish.id)).filter(o => activePersonIds.has(o.personId));
    return {
      hearts: ops.filter(o => o.feeling === 'like').length,
      positives: ops.filter(o => isPositive(o) && !isNegative(o)).length,
      negatives: ops.filter(isNegative).length
    };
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
  const shopParticipants = new Set(opinions.map(o => o.personId));
  const done = (text: string) => { editDirty.current = false; setPanel(''); setLeaveTo(null); setNotice(text); setError(''); ov.reload(); groups.reload(); brands.reload(); };
  const conflict = () => { setPanel(''); setNotice(''); setError('这条评价已在其他设备更新，请重新打开后再修改'); ov.reload(); };
  const openEdit = () => { editDirty.current = false; setNotice(''); setError(''); setLeaveTo(null); setPanel('edit'); };
  const requestClose = (to?: string) => {
    if (editDirty.current) { setLeaveTo(to ?? ''); return; }
    if (to) navigate(to); else setPanel('');
  };
  const confirmLeave = () => {
    const to = leaveTo;
    setLeaveTo(null);
    editDirty.current = false;
    if (!to) { setPanel(''); return; }
    bypass.current = true;
    navigate(to);
    bypass.current = false;
  };

  async function saveRestaurant(v: RestaurantInput) {
    try {
      await api(`/restaurants/${r.id}`, { method: 'PUT', json: { ...v, version: version.current } });
      done('已保存店铺信息');
    } catch (x) {
      if (x instanceof ApiError && x.code === 'VERSION_CONFLICT') {
        const latest = await api<Restaurant>(`/restaurants/${r.id}`).catch(() => null);
        if (latest) {
          version.current = latest.version;
          ov.reload();
          throw new FormConflictError<RestaurantInput>(`其他设备刚修改过这家店（最新店名：${latest.name}）。可以加载最新内容，或保留你的修改继续保存。`, {
            name: latest.name,
            brandName: latest.brandName ?? '',
            address: latest.address,
            location: latest.location ?? null,
            note: latest.note,
            tags: latest.tags,
            budget: latest.budget,
            wantToVisit: latest.wantToVisit ?? false,
            photos: latest.photos,
            menuQr: latest.menuQr ?? null,
            menuUrl: latest.menuUrl ?? '',
            menuProgram: latest.menuProgram ?? ''
          });
        }
      }
      throw x;
    }
  }
  async function act(fn: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); done(ok); } catch (x) { setError(message(x)); } finally { setBusy(false); }
  }
  async function destroy() {
    if (!confirm(`彻底删除「${r.name}」？店铺、菜品和相关评价都会删除，无法恢复。`)) return;
    setError('');
    try { await api(`/restaurants/${r.id}/permanent`, { method: 'DELETE' }); navigate('/shops'); }
    catch (x) { setError(message(x)); }
  }

  if (panel === 'edit') return (
    <>
      <PageHead title="编辑店铺" sub={<>{r.name}{r.archived && <span className="badge">已归档</span>}{r.wantToVisit && <span className="badge badge-wish">待探店</span>}</>} onBack={() => requestClose(back)} />
      {leaveTo !== null && <ConfirmDialog title="放弃修改？" confirmLabel="放弃修改" onConfirm={confirmLeave} onCancel={() => setLeaveTo(null)}>
        这家店的修改还没保存，离开后会丢失。
      </ConfirmDialog>}
      {r.wantToVisit && !r.address && <Notice tone="info">还没填地址；填好后保存，待探店状态会保留。</Notice>}
      <RestaurantForm mode="edit" initial={{ name: r.name, brandName: r.brandName ?? '', address: r.address, location: r.location ?? null, note: r.note, tags: r.tags, budget: r.budget, wantToVisit: r.wantToVisit ?? false, photos: r.photos, menuQr: r.menuQr ?? null, menuUrl: r.menuUrl ?? '', menuProgram: r.menuProgram ?? '' }} groups={tagGroups} brands={brands.data ?? []} submitLabel="保存店铺" onSubmit={saveRestaurant} onCancel={() => requestClose()} onDirtyChange={handleDirty} />
    </>
  );

  return (
    <>
      <PageHead title={r.name} back={back} sub={<>{r.archived && <span className="badge">已归档</span>}{r.wantToVisit && <span className="badge badge-wish">待探店</span>} {r.tags.join(' · ')}</>} action={<Button variant="ghost" className="page-edit" onClick={openEdit}><Pencil size={16} aria-hidden />编辑</Button>} />
      {notice && <Notice tone="ok">{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <section className="card">
          {r.photos[0] && <CoverImage src={photoMedium(r.photos[0])} alt={r.name} className="shop-cover" />}
          {r.address && <p className="meta"><MapPin size={16} aria-hidden />{r.address}</p>}
          {r.brandName && <p className="meta"><Store size={16} aria-hidden />品牌 · {r.brandName}</p>}
          {r.location && <p><Link to={`/?view=map&restaurant=${r.id}`}>在地图上查看这家店</Link></p>}
          {r.budget !== null && <p className="meta">人均约 {r.budget} 元</p>}
          {r.note && <p className="note">{r.note}</p>}
          <PhotoStrip ids={r.photos.slice(1)} />
          <div className="row shop-actions">
            {!r.archived && (r.wantToVisit
              ? <Button variant="soft" disabled={busy} onClick={() => void act(() => api(`/restaurants/${r.id}`, { method: 'PUT', json: { wantToVisit: false, version: version.current } }), '已标记去过')}><BadgeCheck size={16} aria-hidden />去过啦</Button>
              : <Button variant="ghost" disabled={busy} onClick={() => void act(() => api(`/restaurants/${r.id}`, { method: 'PUT', json: { wantToVisit: true, version: version.current } }), '已加入待探店')}><BookmarkPlus size={16} aria-hidden />加入待探店</Button>)}
            {!r.archived && !r.wantToVisit && <button type="button" className="dish-rate" onClick={() => setPanel(panel === 'opinion' ? '' : 'opinion')}>评价</button>}
            {r.archived
              ? <><Button variant="ghost" onClick={() => act(() => api(`/restaurants/${r.id}`, { method: 'PUT', json: { archived: false, version: version.current } }), '已恢复这家店')}>恢复</Button><Button variant="danger" onClick={destroy}><Trash2 size={16} aria-hidden />彻底删除</Button></>
              : <Button variant="ghost" onClick={() => { if (confirm('归档这家店？历史保留。')) void act(() => api(`/restaurants/${r.id}`, { method: 'DELETE' }), '已归档'); }}><Archive size={16} aria-hidden />归档</Button>}
          </div>
          {panel === 'opinion' && <OpinionForm restaurantId={r.id} people={people} opinions={opinions} brandName={r.brandName} onDone={() => done('已保存店铺评价')} onClear={() => done('已清除评价')} onConflict={conflict} onCancel={() => setPanel('')} />}
          {(r.menuQr || r.menuUrl || r.menuProgram) && <details className="order-menu">
            <summary><QrCode size={16} aria-hidden /><span>扫码点餐</span><span className="muted small">点餐码</span></summary>
            <div className="order-menu-body">
              {r.menuQr && <img className="order-qr" src={photoMedium(r.menuQr)} alt="点餐二维码" />}
              <div className="order-menu-actions">
                {r.menuProgram ? <>
                  <Button variant="soft" onClick={async () => setNotice(await copyText(r.menuProgram!) ? '已复制小程序链接，请到微信聊天中粘贴打开' : '复制失败，请用微信扫码')}>复制小程序链接</Button>
                  {r.menuQr && <a className="btn btn-ghost" href={photoMedium(r.menuQr)} download={`${r.name}-点餐二维码.jpg`}>保存二维码</a>}
                </> : <>
                  {r.menuUrl && (menuDirectOpen
                    ? <a className="btn btn-soft" href={r.menuUrl} target="_blank" rel="noopener noreferrer">打开点餐菜单</a>
                    : isMeituanMenu
                      ? <a className="btn btn-soft" href={meituanAppUrl}>在美团中打开菜单</a>
                      : null)}
                  {r.menuUrl && <Button variant="ghost" onClick={async () => setNotice(await copyText(r.menuUrl!) ? '已复制菜单链接，请到微信聊天中粘贴打开' : '复制失败，请保存二维码后用微信/美团扫码')}>复制链接</Button>}
                  {r.menuQr && <a className="btn btn-ghost" href={photoMedium(r.menuQr)} download={`${r.name}-点餐二维码.jpg`}>保存二维码</a>}
                </>}
              </div>
              <p className="muted small">{r.menuProgram ? '这是微信小程序链接，浏览器不能直接打开；请用微信扫一扫或长按下方二维码识别。' : menuDirectOpen ? '点餐页可能需要在对应 App 中登录；打不开时请复制链接或保存二维码。' : isSqbeMenu ? '收钱吧菜单会按环境分流。微信内请长按二维码识别；iPhone Safari 可直接打开；Android/桌面会跳收钱吧官网。' : '微信不能把网页链接直接传给扫一扫。请点“在美团中打开菜单”，或复制链接到微信聊天中打开；也可以保存二维码用另一台手机扫描。'}</p>
            </div>
          </details>}
          <h3 className="sub-title">店铺评价</h3>
          {shopOps.length ? <ul className="op-list">{shopOps.map(o => <li key={o.id}><strong>{pname(o.personId)}</strong><FeelingIcon feeling={o.feeling} again={o.again} />{o.note && <span className="muted small"> — {o.note}</span>}</li>)}</ul>
            : <p className="muted small">还没有店铺评价。</p>}
        </section>

      <section className="card" aria-labelledby="good-title">
        <h2 className="card-title" id="good-title">值得点</h2>
        {goodGroups.length ? <ul className="plain-list">{goodGroups.map(g => <li key={g.key}><strong>{g.dishes.join('、')}</strong><span className="muted small">{g.names.join('、')} 推荐</span></li>)}</ul>
          : <p className="muted small">还没有值得点的菜。</p>}
        {bad.length > 0 && (<>
          <h3 className="sub-title">需要避开</h3>
          <ul className="plain-list avoid-list">{bad.map(d => <li key={d.id}><strong>{d.name}</strong><span className="small">{opinionLine(latestByPerson(dishOps(d.id)).filter(isNegative))}</span></li>)}</ul>
        </>)}
      </section>

      <section className="card dish-card" aria-labelledby="dish-title">
        <div className="card-head"><h2 className="card-title" id="dish-title">菜品评价</h2><Button variant="soft" onClick={() => setPanel(panel === 'dish' ? '' : 'dish')}>添加菜品</Button></div>
        {r.brandName && <p className="muted small">同品牌共享菜品：修改会同步到所有分店，菜品评价通用。</p>}
        {panel === 'dish' && <DishForm restaurantId={r.id} groups={tagGroups} brandName={r.brandName} onDone={() => done('已添加菜品')} onCancel={() => setPanel('')} />}
        {sortedDishes.length ? (
          <div>
            {sortedDishes.map(d => {
              if (panel === `dish:${d.id}`) return <DishForm key={d.id} restaurantId={r.id} dish={d} groups={tagGroups} brandName={r.brandName} onDone={() => done('已保存菜品')} onConflict={() => ov.reload()} onCancel={() => setPanel('')} />;
              const ops = latestByPerson(dishOps(d.id));
              const unrated = activePeople.filter(p => shopParticipants.has(p.id) && !ops.some(o => o.personId === p.id));
              const bothLike = !d.archived && activePeople.length === 2 && ops.filter(o => activePersonIds.has(o.personId) && o.feeling === 'like').length === 2;
              return (
                <div key={d.id}>
                  <div className="dish-row">
                    <div className="dish-top">
                      {d.photos[0] && <CoverImage src={photoThumb(d.photos[0])} alt={d.name} className="dish-thumb" />}
                      <div className="dish-name">
                        <h3>{d.name}{d.variant && <span className="muted small">（{d.variant}）</span>}{d.archived && <span className="badge">已归档</span>}{bothLike && <span className="badge">两人都喜欢</span>}</h3>
                      </div>
                      <div className="dish-actions">
                        {!d.archived && <button type="button" className="dish-rate" onClick={() => setPanel(panel === `opinion:${d.id}` ? '' : `opinion:${d.id}`)}>评价</button>}
                        <Button variant="ghost" aria-label={`编辑 ${d.name}`} onClick={() => setPanel(`dish:${d.id}`)}><Pencil size={16} aria-hidden /></Button>
                        {!d.archived && <Button variant="ghost" aria-label={`归档 ${d.name}`} onClick={() => { if (confirm(`归档「${d.name}」？历史评价会保留。`)) void act(() => api(`/dishes/${d.id}`, { method: 'DELETE' }), '已归档菜品'); }}><Archive size={16} aria-hidden /></Button>}
                      </div>
                    </div>
                    <div className="dish-content">
                      {d.tags.length > 0 && <p className="tags-line">{d.tags.join(' · ')}</p>}
                      {d.origin && <details className="small">
                        <summary>菜名来源 · {(d.origin.evidence ?? [d.origin]).length} 个来源</summary>
                        {(d.origin.evidence ?? [d.origin]).map(origin => <p key={origin.url ?? origin.photoId}><a href={origin.url ?? `/api/photos/${origin.photoId}`} target="_blank" rel="noopener noreferrer">{origin.publisher}</a> · {origin.scope === 'branch' ? origin.restaurantName ?? '分店参考' : '品牌参考'} · {origin.publishedAt ?? '发布日期未知'} · 核查于 {origin.checkedAt}{origin.rawName && ` · 原名：${origin.rawName}`}</p>)}
                      </details>}
                      {ops.length > 0 && <p className="small">{opinionLine(ops)}</p>}
                      {ops.some(o => o.note) && <ul className="dish-notes">{ops.filter(o => o.note).map(o => <li key={o.id}>{pname(o.personId)}：{o.note}</li>)}</ul>}
                      {!d.archived && unrated.length > 0 && <p className="small muted">未评价：{unrated.map(p => p.name).join('、')}</p>}
                      <PhotoStrip ids={d.photos.slice(1)} />
                    </div>
                  </div>
                  {panel === `opinion:${d.id}` && <OpinionForm restaurantId={r.id} people={people} opinions={opinions} dish={d} brandName={r.brandName} onDone={() => done(`已保存「${d.name}」的评价`)} onClear={() => done('已清除评价')} onConflict={conflict} onCancel={() => setPanel('')} />}
                </div>
              );
            })}
          </div>
        ) : <p className="muted small">还没有菜品。</p>}
      </section>

    </>
  );
}
