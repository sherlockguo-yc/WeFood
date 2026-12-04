import { useEffect, useRef, useState } from 'react';
import { distanceMeters, formatDistance, nameMatches, rankPlaces, type MapPoi, type Place } from '../../../shared/geo.js';
import { api, message } from '../api.js';
import { Button, Notice } from './Ui.js';

export type SearchScope = { center?: { lat: number; lng: number; crs: 'GCJ-02' }; viewport?: { sw: { lat: number; lng: number }; ne: { lat: number; lng: number } } };
type SearchInput = SearchScope & { keyword: string };
/** 腾讯最多返回 200 条，超过后只能靠细化关键词或缩小地图范围。 */
const MAX_RESULTS = 200;

export function usePlaces() {
  const [rows, setRows] = useState<Place[]>([]), [candidate, setCandidate] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [searched, setSearched] = useState(false);
  const [more, setMore] = useState(false), [page, setPage] = useState(0), [keyword, setKeyword] = useState('');
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [suggestions, setSuggestions] = useState<Place[]>([]), [suggesting, setSuggesting] = useState(false);
  const request = useRef(0), suggestRequest = useRef(0), lastQuery = useRef<SearchInput | null>(null);
  useEffect(() => () => { request.current++; suggestRequest.current++; }, []);
  function choose(p: Place) { request.current++; suggestRequest.current++; setBusy(false); setSuggesting(false); setError(''); setSuggestions([]); setCandidate(p); setCenter(p.location); }
  function clear(resetRows = false) {
    request.current++; suggestRequest.current++; setBusy(false); setSuggesting(false); setCandidate(null); setError(''); setSuggestions([]);
    if (resetRows) { setRows([]); setMore(false); setSearched(false); setCenter(null); setKeyword(''); }
  }

  async function search(input: SearchInput, nextPage = 1) {
    const text = input.keyword.trim();
    if (!text) { setError('请填写店名'); return; }
    if (!input.center && !input.viewport) { setError('地图还没准备好，请稍后再试'); return; }
    if (nextPage === 1) { lastQuery.current = { ...input, keyword: text }; setRows([]); setPage(0); setMore(false); setSearched(false); setKeyword(text); }
    const ticket = ++request.current; setBusy(true); setError(''); setCandidate(null); setSuggestions([]);
    try {
      const r = await api<{ places: Place[]; hasMore: boolean }>('/maps/search', { method: 'POST', json: { ...lastQuery.current, page: nextPage } });
      if (ticket !== request.current) return;
      const ranked = rankPlaces(r.places, text);
      setRows(nextPage === 1 ? ranked : x => [...x, ...ranked]); setPage(nextPage); setMore(r.hasMore); setSearched(true);
    } catch (e) { if (ticket === request.current) setError(message(e)); }
    finally { if (ticket === request.current) setBusy(false); }
  }

  async function suggest(input: string, center?: { lat: number; lng: number }) {
    const text = input.trim();
    const ticket = ++suggestRequest.current;
    if (text.length < 2) { setSuggesting(false); setSuggestions([]); return; }
    setSuggesting(true);
    try {
      const r = await api<{ places: Place[] }>('/maps/suggest', { method: 'POST', json: { keyword: text, ...(center ? { center: { ...center, crs: 'GCJ-02' } } : {}) } });
      if (ticket !== suggestRequest.current) return;
      setSuggestions(rankPlaces(r.places, text).slice(0, 8));
    } catch { if (ticket === suggestRequest.current) setSuggestions([]); }
    finally { if (ticket === suggestRequest.current) setSuggesting(false); }
  }

  /** 底图店名点击：严格 1 公里内解析，不自动扩大范围，避免把别的分店混进来。 */
  async function poi(p: MapPoi) {
    const ticket = ++request.current; setBusy(true); setError(''); setCandidate(null); setCenter(p); setRows([]); setMore(false); setSuggestions([]);
    const input: SearchInput = { keyword: p.name, center: { lat: p.lat, lng: p.lng, crs: 'GCJ-02' } };
    lastQuery.current = input; setKeyword(p.name);
    try {
      const r = await api<{ places: Place[]; hasMore: boolean }>('/maps/search', { method: 'POST', json: { ...input, radiusMeters: 1000, autoExtend: false, page: 1 } });
      if (ticket !== request.current) return;
      setRows(r.places); setMore(r.hasMore); setPage(1); setSearched(true);
      const matched = r.places.filter(x => x.name === p.name && distanceMeters(x.location, p) <= 150);
      if (matched.length === 1 && !r.hasMore) setCandidate(matched[0]);
      else setError(r.places.length ? `「${p.name}」可能有多家分店，请从候选中选正确的一家` : `未查询到「${p.name}」的完整资料，可换关键词搜索或手动标点`);
    } catch (e) { if (ticket === request.current) setError(message(e)); }
    finally { if (ticket === request.current) setBusy(false); }
  }

  async function pick(p: { lat: number; lng: number }) {
    const ticket = ++request.current; setBusy(true); setError(''); setSuggestions([]);
    const manual: Place = { name: '', address: '', category: '手动标记', location: { ...p, crs: 'GCJ-02', source: 'manual' } };
    setCandidate(manual); setCenter(p);
    try {
      const r = await api<{ address: string }>('/maps/reverse', { method: 'POST', json: p });
      if (ticket === request.current) setCandidate({ ...manual, address: r.address });
    } catch (e) { if (ticket === request.current) setError(`${message(e)}，位置已保留，请手填店铺地址。`); }
    finally { if (ticket === request.current) setBusy(false); }
  }

  const loadMore = () => (lastQuery.current && more && !busy ? search(lastQuery.current, page + 1) : Promise.resolve());
  return { rows, candidate, busy, error, searched, more, keyword, center, suggestions, suggesting, choose, clear, search, suggest, poi, pick, setCenter, loadMore };
}

export function PlaceSearch({ places, enabled, keyword = '', scope, viewportScope }: {
  places: ReturnType<typeof usePlaces>; enabled: boolean; keyword?: string; scope: SearchScope; viewportScope?: SearchScope;
}) {
  const [text, setText] = useState(keyword);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const onChange = (value: string) => {
    setText(value);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void places.suggest(value, scope.center), 300);
  };
  const submit = () => void places.search({ keyword: text.trim(), ...scope });
  return <div role="group" aria-label="搜索地图店铺">
    {!enabled && <Notice tone="warn">尚未配置地图搜索，可手填地址。</Notice>}
    <div className="inline-add">
      <input aria-label="地图搜索店名" value={text} maxLength={96} onChange={e => onChange(e.target.value)} placeholder="输入店名，搜地图中心附近"
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (enabled) submit(); } }} />
      <Button variant="soft" disabled={places.busy || !enabled} onClick={submit}>{places.busy ? '查询中…' : '搜索店铺'}</Button>
    </div>
    {viewportScope && <Button variant="ghost" disabled={places.busy || !enabled || !text.trim()} onClick={() => void places.search({ keyword: text.trim(), ...viewportScope })}>搜索此区域</Button>}
    {places.suggestions.length > 0 && <ul className="list suggest-list" aria-label="联想候选">
      {places.suggestions.map((p, i) => <li key={`${p.location.providerId}-${i}`}>
        <button type="button" className="suggest-item" onClick={() => places.choose(p)}>
          <strong>{p.name}</strong>
          <span className="small">{p.address || '地址缺失'}</span>
          <span className="muted small">{[p.district, p.distance !== undefined ? formatDistance(p.distance) : ''].filter(Boolean).join(' · ')}</span>
        </button>
      </li>)}
    </ul>}
    {places.suggesting && <p className="muted small" role="status">正在联想…</p>}
    {places.error && <Notice tone="error">{places.error}</Notice>}
    {places.busy && <p className="muted small" role="status">查询中…</p>}
  </div>;
}

export function PlaceResults({ places, onChoose, disabled = false }: { places: ReturnType<typeof usePlaces>; onChoose?: (place: Place) => void; disabled?: boolean }) {
  const sentinel = useRef<HTMLParagraphElement>(null);
  const { more, busy, rows, loadMore } = places;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || busy) return;
    const observer = new IntersectionObserver(entries => { if (entries[0]?.isIntersecting) void loadMore(); }, { rootMargin: '160px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [more, busy, rows.length, loadMore]);
  return <>
    {rows.length > 0 && <ul className="list poi-list" aria-label="地图候选店铺">{rows.map((p, i) => <li key={`${p.location.providerId}-${i}`}>
      <div>
        <strong>{p.name}</strong>
        <p className="small">{p.address || '地址缺失'}</p>
        <p className="muted small poi-meta">
          <span>{[p.category, p.distance !== undefined ? formatDistance(p.distance) : ''].filter(Boolean).join(' · ')}</span>
          {places.keyword && !nameMatches(p, places.keyword) && <span className="badge">地址提及</span>}
        </p>
      </div>
      <Button variant="soft" disabled={disabled} onClick={() => onChoose ? onChoose(p) : places.choose(p)}>{onChoose ? '选这家店' : '选这家'}</Button>
    </li>)}</ul>}
    {places.searched && !rows.length && !busy && <p className="muted small">附近没有匹配的店铺，可以拖动地图换个位置或换个关键词。</p>}
    {more && <p ref={sentinel} className="muted small" role="status">{busy ? '正在加载更多…' : '继续下滑加载更多'}</p>}
    {!more && rows.length >= MAX_RESULTS && <p className="muted small">已达 {MAX_RESULTS} 条上限，请细化关键词或拖动地图缩小范围。</p>}
  </>;
}
