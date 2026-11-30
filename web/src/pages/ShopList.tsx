import { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { api, type Restaurant, type TagGroup } from '../api.js';
import { Button, Empty, Link, LoadState, PageHead, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';
import { RestaurantForm, type RestaurantInput } from './Restaurant.js';

export function ShopList() {
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?limit=1000'), []);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const [adding, setAdding] = useState(false);

  async function create(v: RestaurantInput) {
    const shop = await api<Restaurant>('/restaurants', { method: 'POST', json: v });
    navigate(`/restaurants/${encodeURIComponent(shop.id)}`);
  }

  return (
    <>
      <PageHead title="店铺" sub="记住每家店哪些菜好吃、哪些不好吃" action={<Button variant="soft" onClick={() => setAdding(x => !x)}><Plus size={16} aria-hidden />添加店铺</Button>} />
      {adding && <RestaurantForm groups={groups.data ?? []} submitLabel="添加店铺" onSubmit={create} onCancel={() => setAdding(false)} />}
      {!shops.data ? <LoadState error={shops.error} onRetry={shops.reload} />
        : shops.data.length ? (
          <ol className="list">
            {shops.data.map(shop => <li key={shop.id}>
              <Link to={`/restaurants/${encodeURIComponent(shop.id)}`} className="card result">
                <h2>{shop.name}</h2>
                {shop.address && <p className="muted small">{shop.address}</p>}
                {shop.tags.length > 0 && <p className="tags-line">{shop.tags.join(' · ')}</p>}
                <p className="result-more">查看菜品与评价 <ChevronRight size={14} aria-hidden /></p>
              </Link>
            </li>)}
          </ol>
        ) : <Empty title="还没有店铺"><Button variant="soft" onClick={() => setAdding(true)}>添加第一家店</Button></Empty>}
    </>
  );
}
