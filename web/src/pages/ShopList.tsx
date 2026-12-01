import { useState } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { api, message, type Restaurant, type TagGroup } from '../api.js';
import { Button, CoverImage, Empty, Link, LoadState, Notice, photoThumb, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';
import { RestaurantForm, type RestaurantInput } from './RestaurantForms.js';

export function ShopList() {
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const all = shops.data ?? [];
  const term = query.trim().toLowerCase();
  const matches = (shop: Restaurant) => !term || [shop.name, shop.address, ...shop.tags].some(v => v.toLowerCase().includes(term));
  const active = all.filter(shop => !shop.archived && matches(shop));
  const archived = all.filter(shop => shop.archived && matches(shop));
  const archivedTotal = all.filter(shop => shop.archived).length;

  async function create(v: RestaurantInput) {
    const shop = await api<Restaurant>('/restaurants', { method: 'POST', json: v });
    navigate(`/restaurants/${encodeURIComponent(shop.id)}`);
  }

  async function destroy(shop: Restaurant) {
    if (!confirm(`彻底删除「${shop.name}」？店铺、菜品和相关评价都会删除，无法恢复。`)) return;
    setError('');
    try {
      await api(`/restaurants/${encodeURIComponent(shop.id)}/permanent`, { method: 'DELETE' });
      shops.reload();
    } catch (x) { setError(message(x)); }
  }

  return (
    <>
      <div className="shop-toolbar">
        <input aria-label="搜索店铺" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索店铺、地址或标签" />
        <Button variant="soft" onClick={() => setAdding(x => !x)}><Plus size={16} aria-hidden />添加店铺</Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {adding && <RestaurantForm groups={groups.data ?? []} submitLabel="添加店铺" onSubmit={create} onCancel={() => setAdding(false)} />}
      {!shops.data ? <LoadState error={shops.error} onRetry={shops.reload} />
        : active.length ? (
          <ol className="list">
            {active.map(shop => <li key={shop.id}>
              <Link to={`/restaurants/${encodeURIComponent(shop.id)}`} className="card result">
                <div className="result-row">
                  <CoverImage src={shop.photos[0] ? photoThumb(shop.photos[0]) : undefined} alt={shop.name} className="result-cover" fallback="store" />
                  <div className="result-main">
                    <h2>{shop.name}</h2>
                    {shop.address && <p className="muted small">{shop.address}</p>}
                    {shop.tags.length > 0 && <p className="tags-line">{shop.tags.join(' · ')}</p>}
                    <p className="result-more">查看菜品与评价 <ChevronRight size={14} aria-hidden /></p>
                  </div>
                </div>
              </Link>
            </li>)}
          </ol>
        ) : <Empty title={term ? '没有找到店铺' : archivedTotal ? '没有未归档的店铺' : '还没有店铺'}><Button variant="soft" onClick={() => setAdding(true)}>添加店铺</Button></Empty>}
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
              <div className="row"><Button variant="danger" onClick={() => destroy(shop)}><Trash2 size={16} aria-hidden />彻底删除</Button></div>
            </div>
          </li>)}
        </ol>
      </>}
    </>
  );
}
