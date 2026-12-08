import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Mic, Plus, Trash2 } from 'lucide-react';
import { api, message, type Brand, type Restaurant, type VoiceDraft } from '../api.js';
import { Button, ConfirmDialog, CoverImage, Empty, Link, LoadState, Notice, photoThumb, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';

export function ShopList() {
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const brands = useLoad(() => api<Brand[]>('/brands'), []);
  const drafts = useLoad(() => api<VoiceDraft[]>('/voice/drafts'), []);
  const pending = drafts.data ?? [];
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [destroying, setDestroying] = useState<Restaurant | null>(null);
  const all = shops.data ?? [];
  const term = query.trim().toLowerCase();
  const matches = (shop: Restaurant) => !term || [shop.name, shop.brandName ?? '', shop.address, ...shop.tags].some(v => v.toLowerCase().includes(term));
  const active = all.filter(shop => !shop.archived && matches(shop));
  const wishlist = active.filter(shop => shop.wantToVisit);
  const visited = active.filter(shop => !shop.wantToVisit);
  const [tab, setTab] = useState<'wish' | 'visited'>('visited');
  /** 首次拿到数据时，只有待探店有内容就先停在待探店，免得一进来对着空列表。 */
  const settled = useRef(false);
  useEffect(() => {
    if (settled.current || !shops.data) return;
    settled.current = true;
    const hasVisited = shops.data.some(shop => !shop.archived && !shop.wantToVisit);
    const hasWish = shops.data.some(shop => !shop.archived && shop.wantToVisit);
    if (!hasVisited && hasWish) setTab('wish');
  }, [shops.data]);
  const tabLabel = tab === 'wish' ? '待探店' : '去过的店';
  const otherLabel = tab === 'wish' ? '去过的店' : '待探店';
  const shown = tab === 'wish' ? wishlist : visited;
  const otherCount = tab === 'wish' ? visited.length : wishlist.length;
  const archived = all.filter(shop => shop.archived && matches(shop));
  const archivedTotal = all.filter(shop => shop.archived).length;

  async function destroy(shop: Restaurant) {
    setError('');
    try { await api(`/restaurants/${encodeURIComponent(shop.id)}/permanent`, { method: 'DELETE' }); shops.reload(); }
    catch (x) { setError(message(x)); }
    finally { setDestroying(null); }
  }

  const shopCard = (shop: Restaurant, wish: boolean) => {
    const needsAddress = wish && !shop.address?.trim();
    const brand = brands.data?.find(b => b.id === shop.brandId || (!shop.brandId && shop.brandName && b.name === shop.brandName));
    const content = <>
      <div className="result-row">
        <CoverImage src={shop.photos[0] ? photoThumb(shop.photos[0]) : undefined} alt={shop.name} className="result-cover" fallback="store" />
        <div className="result-main">
          <h2>{shop.name}</h2>
          {shop.brandName && <p className="muted small">品牌 · {shop.brandName}{brand && brand.restaurantCount > 1 && <span className="badge">连锁 · {brand.restaurantCount} 家</span>}</p>}
          {shop.address ? <p className="muted small">{shop.address}</p> : needsAddress && <p className="muted small">还没填地址</p>}
          {shop.tags.length > 0 && <p className="tags-line">{shop.tags.join(' · ')}</p>}
          <p className="result-more">{wish ? '看看这家店' : '查看菜品与评价'} <ChevronRight size={14} aria-hidden /></p>
        </div>
      </div>
    </>;
    const to = `/restaurants/${encodeURIComponent(shop.id)}`;
    if (!needsAddress) return <li key={shop.id}><Link to={to} className="card result">{content}</Link></li>;
    return <li key={shop.id}>
      <div className="card result">
        <Link to={to} className="result-body">{content}</Link>
        <div className="row"><Button variant="ghost" onClick={() => navigate(`${to}/edit`)}>补充地址</Button></div>
      </div>
    </li>;
  };

  return (
    <>
      <div className="shop-toolbar">
        <input aria-label="搜索店铺" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索店铺、地址或标签" />
      </div>
      <div className="shop-actions">
        <Button variant="soft" onClick={() => navigate('/shops/new')}><Plus size={16} aria-hidden />添加店铺</Button>
        <Button variant="soft" onClick={() => navigate('/voice')}><Mic size={16} aria-hidden />语音添加</Button>
      </div>
      {pending.length > 0 && <p className="shop-drafts">
        还有 {pending.length} 条未完成的语音草稿
        <button type="button" className="link-btn" onClick={() => navigate('/voice/drafts')}>继续录入</button>
      </p>}
      {error && <Notice tone="error">{error}</Notice>}
      {!shops.data ? <LoadState error={shops.error} onRetry={shops.reload} />
        : all.some(shop => !shop.archived) ? <>
          <div className="list-tabs" role="tablist" aria-label="店铺分类">
            <button type="button" role="tab" className="list-tab" aria-selected={tab === 'wish'} onClick={() => setTab('wish')}>
              待探店<span className="list-tab-count">{wishlist.length}</span>
            </button>
            <button type="button" role="tab" className="list-tab" aria-selected={tab === 'visited'} onClick={() => setTab('visited')}>
              去过的店<span className="list-tab-count">{visited.length}</span>
            </button>
          </div>
          <section aria-label={tabLabel}>
            {shown.length > 0
              ? <ol className="list">{shown.map(shop => shopCard(shop, tab === 'wish'))}</ol>
              : <Empty title={term ? '没有找到店铺' : `${tabLabel}还是空的`}>
                {term
                  ? otherCount > 0 && <>
                    <p className="muted small">{otherLabel}里有 {otherCount} 家</p>
                    <Button variant="soft" onClick={() => setTab(tab === 'wish' ? 'visited' : 'wish')}>去看看</Button>
                  </>
                  : tab === 'wish'
                    ? <p className="muted small">添加店铺时选「还没去过」，就会收进这里。</p>
                    : <Button variant="soft" onClick={() => navigate('/shops/new')}>添加店铺</Button>}
              </Empty>}
          </section>
        </> : <Empty title={term ? '没有找到店铺' : archivedTotal ? '没有未归档的店铺' : '还没有店铺'}>
          <Button variant="soft" onClick={() => navigate('/shops/new')}>添加店铺</Button>
          {!term && !archivedTotal && <p className="muted small">想去的店可以在添加时选「还没去过」。</p>}
        </Empty>}
      {archived.length > 0 && <div className="archive-toggle">
        <Button variant="ghost" onClick={() => setShowArchived(x => !x)}>{showArchived ? '隐藏已归档' : `显示已归档（${archived.length}）`}</Button>
      </div>}
      {showArchived && archived.length > 0 && <>
        <h2 className="sub-title">已归档</h2>
        <ol className="list">
          {archived.map(shop => <li key={shop.id}>
            <div className="card result">
              <Link to={`/restaurants/${encodeURIComponent(shop.id)}`} className="result-body">
                <div className="result-row">
                  <CoverImage src={shop.photos[0] ? photoThumb(shop.photos[0]) : undefined} alt={shop.name} className="result-cover" fallback="store" />
                  <div className="result-main">
                    <h2>{shop.name}<span className="badge">已归档</span></h2>
                    {shop.address && <p className="muted small">{shop.address}</p>}
                    {shop.tags.length > 0 && <p className="tags-line">{shop.tags.join(' · ')}</p>}
                    <p className="result-more">查看菜品与评价 <ChevronRight size={14} aria-hidden /></p>
                  </div>
                </div>
              </Link>
              <div className="row"><Button variant="danger" onClick={() => setDestroying(shop)}><Trash2 size={16} aria-hidden />彻底删除</Button></div>
            </div>
          </li>)}
        </ol>
      </>}
      {destroying && <ConfirmDialog title={`彻底删除「${destroying.name}」？`} confirmLabel="彻底删除" cancelLabel="取消" danger onConfirm={() => void destroy(destroying)} onCancel={() => setDestroying(null)}>
        店铺、菜品和相关评价都会删除，无法恢复。
      </ConfirmDialog>}
    </>
  );
}
