import { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { api, type Dish, type Meal, type Person, type Restaurant } from '../api.js';
import { Button, Empty, Link, LoadState, PageHead, fmtTime, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';

export function RecordList() {
  const [showArchived, setShowArchived] = useState(false);
  const data = useLoad(async () => {
    const [meals, restaurants, dishes, people] = await Promise.all([
      api<Meal[]>('/meals?limit=1000'),
      api<Restaurant[]>('/restaurants?archived=include&limit=1000'),
      api<Dish[]>('/dishes?archived=include&limit=1000'),
      api<Person[]>('/people?archived=include')
    ]);
    return { meals, restaurants, dishes, people };
  }, []);

  const shopName = (id: string) => data.data?.restaurants.find(r => r.id === id)?.name ?? '已删除的店铺';
  const dishName = (id: string) => data.data?.dishes.find(d => d.id === id)?.name ?? '已删除的菜';
  const personName = (id: string) => data.data?.people.find(p => p.id === id)?.name ?? '某人';
  const personIndex = new Map([...(data.data?.people ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((p, i) => [p.id, i]));
  const attendees = (meal: Meal) => [...meal.people].sort((a, b) => (personIndex.get(a) ?? 999) - (personIndex.get(b) ?? 999)).map(personName).join('、') || '—';
  const dishes = (meal: Meal) => {
    const names = meal.dishes.map(dishName);
    if (!names.length) return '没有记录菜品';
    return names.slice(0, 3).join('、') + (names.length > 3 ? ` 等 ${names.length} 道` : '');
  };
  const ratings = (meal: Meal) => {
    const like = meal.opinions.filter(o => o.feeling === 'like').length;
    const good = meal.opinions.filter(o => o.feeling === 'good').length;
    const neutral = meal.opinions.filter(o => o.feeling === 'neutral').length;
    const dislike = meal.opinions.filter(o => o.feeling === 'dislike').length;
    return [like ? `好吃 ${like}` : '', good ? `良好 ${good}` : '', neutral ? `一般 ${neutral}` : '', dislike ? `不好吃 ${dislike}` : ''].filter(Boolean).join(' · ') || '还没评价';
  };
  const allMeals = data.data?.meals ?? [];
  const archivedShops = new Set((data.data?.restaurants ?? []).filter(r => r.archived).map(r => r.id));
  const archivedMeals = allMeals.filter(m => archivedShops.has(m.restaurantId));
  const visibleMeals = showArchived ? allMeals : allMeals.filter(m => !archivedShops.has(m.restaurantId));

  return <>
    <PageHead title="记录" sub="吃过的每一顿" action={<Button variant="soft" onClick={() => navigate('/record/new')}><Plus size={18} aria-hidden />新增</Button>} />
    {data.data && archivedMeals.length > 0 && <div className="row">
      <Button variant="ghost" onClick={() => setShowArchived(value => !value)}>{showArchived ? '隐藏已归档记录' : `显示已归档记录（${archivedMeals.length}）`}</Button>
    </div>}
    {!data.data
      ? <LoadState error={data.error} onRetry={data.reload} />
      : !visibleMeals.length
        ? <Empty title={allMeals.length ? '已归档的记录已隐藏' : '还没有记录'}>
          {allMeals.length
            ? `有 ${archivedMeals.length} 条记录所属店铺已归档。点上方“显示已归档记录”可以查看并恢复店铺。`
            : <>点右上角“新增”，记下第一顿。<br /><Button variant="soft" onClick={() => navigate('/record/new')}>记第一顿</Button></>}
        </Empty>
        : <ol className="list">
          {visibleMeals.map(meal => <li key={meal.id}>
            <Link to={`/restaurants/${meal.restaurantId}?from=record`} className="card result">
              <h2>{shopName(meal.restaurantId)}{archivedShops.has(meal.restaurantId) && <span className="badge">已归档</span>}</h2>
              <p className="muted small">{fmtTime(meal.date)} · 和 {attendees(meal)}</p>
              <p className="small">{dishes(meal)}</p>
              <p className="small">{ratings(meal)}</p>
              <p className="result-more">查看店铺详情 <ChevronRight size={14} aria-hidden /></p>
            </Link>
          </li>)}
        </ol>}
  </>;
}
