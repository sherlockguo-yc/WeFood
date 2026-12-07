import { MapPin } from 'lucide-react';
import { api, type Restaurant } from '../api.js';
import { FoodMap } from '../components/FoodMap.js';
import { Link, LoadState, Notice, PageHead, useLoad } from '../components/Ui.js';

export function RestaurantMapPage({ id }: { id: string }) {
  const back = `/restaurants/${encodeURIComponent(id)}`;
  const shop = useLoad(() => api<Restaurant>(`/restaurants/${encodeURIComponent(id)}`), [id]);
  if (!shop.data) return <><PageHead title="店铺位置" back={back} /><LoadState error={shop.error} onRetry={shop.reload} /></>;
  const r = shop.data;
  return <>
    <PageHead title="店铺位置" back={back} sub={r.name} />
    <section className="card" aria-label="店铺位置">
      {r.location ? <>
        <FoodMap points={[{ id: r.id, ...r.location }]} center={r.location} variant="private" autoLocate={false} showLocate={false} />
        <p className="meta"><MapPin size={16} aria-hidden />{r.address || '地址未填写'}</p>
      </> : <>
        <Notice tone="info">这家店还没有标记地图位置。</Notice>
        {r.address && <p className="meta"><MapPin size={16} aria-hidden />{r.address}</p>}
        <div className="row"><Link to={`${back}/edit`} className="btn btn-soft">编辑店铺并标记位置</Link></div>
      </>}
    </section>
  </>;
}
