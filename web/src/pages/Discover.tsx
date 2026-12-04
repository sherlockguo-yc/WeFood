import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { MapExplorer } from '../components/MapExplorer.js';
import { api, type Person, type Restaurant, type TagGroup } from '../api.js';
import { Button, Chip, CoverImage, Empty, Link, LoadState, PageHead, photoThumb, useLoad } from '../components/Ui.js';

type Result = { restaurant: Restaurant; reasons: string[]; warnings: string[]; mustOrder: string[]; avoid: string[]; rated: boolean };

export function Discover() {
  const people = useLoad(() => api<Person[]>('/people'), []);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const peopleList = [...(people.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const [who, setWho] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [budget, setBudget] = useState('');
  const [view, setView] = useState<'list' | 'map'>(() => new URLSearchParams(location.search).get('view') === 'map' ? 'map' : 'list');
  const [mapSelection, setMapSelection] = useState(() => new URLSearchParams(location.search).get('restaurant') ?? '');
  const qs = new URLSearchParams();
  if (who.length) qs.set('people', who.join(','));
  if (tags.length) qs.set('tags', tags.join(','));
  if (budget.trim()) qs.set('budget', budget.trim());
  const q = qs.toString();
  const res = useLoad(() => api<{ results: Result[]; libraryEmpty: boolean }>(`/discover${q ? `?${q}` : ''}`), [q]);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const hasFilter = !!(who.length || tags.length || budget.trim());
  const clear = () => { setWho([]); setTags([]); setBudget(''); };
  const points = useMemo(() => (res.data?.results ?? []).flatMap(r => r.restaurant.location ? [{ id: r.restaurant.id, ...r.restaurant.location }] : []), [res.data]);
  const unlocated = (res.data?.results ?? []).filter(r => !r.restaurant.location);
  const picked = res.data?.results.find(r => r.restaurant.id === mapSelection);

  return (
    <>
      <PageHead title="今天吃什么" />
      <section className="card filters" aria-label="筛选条件">
        {peopleList.length > 0 && (
          <div className="filter-row" role="group" aria-label="和谁">
            <span className="filter-label">和谁</span>
            <div className="chips">{peopleList.map(p => <Chip key={p.id} on={who.includes(p.id)} onClick={() => toggle(who, setWho, p.id)}>{p.name}</Chip>)}</div>
          </div>
        )}
        {(groups.data ?? []).map(g => g.names.length ? (
          <div className="filter-row" role="group" aria-label={g.category} key={g.category}>
            <span className="filter-label">{g.category}</span>
            <div className="chips">{g.names.map(n => <Chip key={n} on={tags.includes(n)} onClick={() => toggle(tags, setTags, n)}>{n}</Chip>)}</div>
          </div>
        ) : null)}
        <div className="filter-row budget-row">
          <label className="filter-label" htmlFor="discover-budget">预算</label>
          <input id="discover-budget" inputMode="numeric" value={budget} onChange={e => setBudget(e.target.value.replace(/[^\d]/g, ''))} placeholder="不限" />
        </div>
        {hasFilter && <Button variant="ghost" onClick={clear}>清空条件</Button>}
      </section>
      <div className="chips view-switch" role="group" aria-label="查看方式">
        <Chip on={view === 'list'} onClick={() => setView('list')}>列表</Chip>
        <Chip on={view === 'map'} onClick={() => setView('map')}>地图</Chip>
      </div>

      {!res.data ? <LoadState error={res.error} onRetry={res.reload} />
        : view === 'map' ? (
          <section aria-label="地图找店">
            <p className="muted small">{points.length} 家已标记 · {unlocated.length} 家待标记。</p>
            <MapExplorer points={points} onSelect={setMapSelection} onRefresh={res.reload} />
            {picked && <section className="card map-result" aria-label="选中的店铺">
              <h2>{picked.restaurant.name}{picked.restaurant.wantToVisit && <span className="badge badge-wish">待探店</span>}</h2><p className="small">{picked.restaurant.address}</p>
              {picked.restaurant.brandName && <p className="muted small">品牌 · {picked.restaurant.brandName}</p>}
              <p className="small">{picked.reasons.join('；') || '尚未评价'}</p>
              {picked.mustOrder.length > 0 && <p className="must"><strong>必点</strong>{picked.mustOrder.join('、')}</p>}
              {picked.avoid.length > 0 && <p className="avoid"><strong>注意</strong>{picked.avoid.join('；')}</p>}
              <Link to={`/restaurants/${picked.restaurant.id}`} className="btn btn-soft">查看店铺和点评</Link>
            </section>}
            {unlocated.length > 0 && <div className="card"><h3>待标记的店铺</h3>
              <ul className="plain-list">{unlocated.map(r => <li key={r.restaurant.id}><Link to={`/restaurants/${r.restaurant.id}`}>{r.restaurant.name}</Link></li>)}</ul>
            </div>}
          </section>
        ) : res.data.libraryEmpty ? (
          <Empty title="还没有店铺"><Link to="/shops" className="btn btn-soft">添加店铺</Link></Empty>
        ) : !res.data.results.length ? (
          <Empty title="没有符合这些条件的店"><Button variant="soft" onClick={clear}>清空条件</Button></Empty>
        ) : (
          <ol className="results" aria-label="推荐结果">
            {res.data.results.map(r => (
              <li key={r.restaurant.id}>
                <Link to={`/restaurants/${r.restaurant.id}`} className="card result">
                  <div className="result-row">
                    <CoverImage src={r.restaurant.photos[0] ? photoThumb(r.restaurant.photos[0]) : undefined} alt={r.restaurant.name} className="result-cover" fallback="store" />
                    <div className="result-main">
                      <div className="result-top"><h2>{r.restaurant.name}</h2><span>{r.restaurant.wantToVisit && <span className="badge badge-wish">待探店</span>}{!r.rated && <span className="badge">尚未评价</span>}</span></div>
                      {r.restaurant.brandName && <p className="tags-line">品牌 · {r.restaurant.brandName}</p>}
                      {r.restaurant.tags.length > 0 && <p className="tags-line">{r.restaurant.tags.join(' · ')}</p>}
                      {r.reasons.length > 0 && <ul className="reasons">{r.reasons.map(x => <li key={x}>{x}</li>)}</ul>}
                      {r.mustOrder.length > 0 && <p className="must"><strong>必点</strong>{r.mustOrder.join('、')}</p>}
                      {r.avoid.length > 0 && <p className="avoid"><strong>注意</strong>{r.avoid.join('；')}</p>}
                      {r.warnings.length > 0 && <p className="warn-line">{r.warnings.join('；')}</p>}
                      <p className="result-more">查看店铺详情 <ChevronRight size={14} aria-hidden /></p>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ol>
        )}
    </>
  );
}
