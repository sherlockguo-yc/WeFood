import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { ApiError, api, message, type Dish, type Person, type Restaurant, type TagGroup } from '../api.js';
import { Button, Chip, ConfirmDialog, Field, LoadState, Notice, PageHead, useLoad } from '../components/Ui.js';

function PeopleCard() {
  const people = useLoad(() => api<Person[]>('/people?archived=include'), []);
  /** 顺序以服务端为准（含手动调整后的排序），不再按创建时间重排。 */
  const peopleList = people.data ?? [];
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(''), [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); people.reload(); }
    catch (x) {
      if (x instanceof ApiError && x.code === 'VERSION_CONFLICT') {
        people.reload();
        setError('这条记录已在其他设备修改，已加载最新版本；请再保存一次。');
      } else setError(message(x));
    }
  };
  const move = (id: string, delta: number) => {
    const order = peopleList.map(p => p.id);
    const from = order.indexOf(id), to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    void run(() => api('/people/reorder', { method: 'POST', json: { order } }));
  };
  return (
    <section className="card" aria-labelledby="people-title">
      <h2 className="card-title" id="people-title">人物</h2>
      <p className="muted small">顺序决定评价里名字的排列；隐藏后不再出现在评价选项里，历史评价保留。</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!people.data ? <LoadState error={people.error} onRetry={people.reload} /> : (
        <ul className="plain-list">
          {peopleList.map((p, index) => (
            <li key={p.id} className="split">
              {editing === p.id
                ? <input aria-label={`${p.name}的名字`} value={draft} maxLength={60} autoFocus onChange={e => setDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void run(() => api(`/people/${p.id}`, { method: 'PUT', json: { name: draft, version: p.version } })).then(() => setEditing('')); } }} />
                : <span className="person-name">{p.name}{p.archived && <span className="badge">已隐藏</span>}</span>}
              <div className="row">
                {editing === p.id
                  ? <><Button variant="soft" onClick={() => void run(() => api(`/people/${p.id}`, { method: 'PUT', json: { name: draft, version: p.version } })).then(() => setEditing(''))}>保存</Button><Button variant="ghost" onClick={() => setEditing('')}>取消</Button></>
                  : <Button variant="ghost" onClick={() => { setEditing(p.id); setDraft(p.name); }}>改名</Button>}
                <Button variant="ghost" aria-label={`${p.name}上移`} disabled={index === 0} onClick={() => move(p.id, -1)}><ArrowUp size={16} aria-hidden /></Button>
                <Button variant="ghost" aria-label={`${p.name}下移`} disabled={index === peopleList.length - 1} onClick={() => move(p.id, 1)}><ArrowDown size={16} aria-hidden /></Button>
                {p.archived
                  ? <Button variant="ghost" onClick={() => void run(() => api(`/people/${p.id}`, { method: 'PUT', json: { archived: false, version: p.version } }))}>恢复</Button>
                  : <Button variant="ghost" onClick={() => void run(() => api(`/people/${p.id}`, { method: 'DELETE' }))}>隐藏</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-add" onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) void run(async () => { await api('/people', { method: 'POST', json: { name: name.trim() } }); setName(''); }); }}>
        <input aria-label="新人物名字" placeholder="如：女朋友、小王" value={name} maxLength={60} onChange={e => setName(e.target.value)} />
        <Button type="submit" variant="soft" disabled={!name.trim()}>添加</Button>
      </form>
    </section>
  );
}

/** 7 个以上选项用带筛选的列表，不用原生下拉。 */
function TagPicker({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const [term, setTerm] = useState('');
  const filtered = options.filter(t => t.toLowerCase().includes(term.trim().toLowerCase()));
  return <div className="field" role="group" aria-label={label}>
    <span className="field-label">{label}</span>
    <input aria-label={`${label}：筛选`} value={term} onChange={e => setTerm(e.target.value)} placeholder="输入筛选" />
    <div className="chips scroll-chips">{filtered.map(t => <Chip key={t} on={value === t} onClick={() => onChange(t)}>{t}</Chip>)}</div>
    {!filtered.length && <p className="muted small">没有匹配的标签。</p>}
  </div>;
}

function TagsCard() {
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const dishes = useLoad(() => api<Dish[]>('/dishes?archived=include&limit=1000'), []);
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const all = [...new Set((groups.data ?? []).flatMap(g => g.names))];
  const custom = groups.data?.find(g => g.category === '我的标签')?.names ?? [];
  const impact = (tag: string) => (shops.data ?? []).filter(s => s.tags.includes(tag)).length + (dishes.data ?? []).filter(d => d.tags.includes(tag)).length;
  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { setMsg({ tone: 'ok', text: await fn() }); groups.reload(); }
    catch (x) {
      if (x instanceof ApiError && x.code === 'VERSION_CONFLICT') {
        groups.reload();
        setMsg({ tone: 'error', text: '标签数据已在其他设备修改，已刷新，请重试。' });
      } else setMsg({ tone: 'error', text: message(x) });
    }
  };
  return (
    <section className="card" aria-labelledby="tags-title">
      <h2 className="card-title" id="tags-title">标签</h2>
      {custom.length > 0 && <div className="tag-manage">
        {custom.map(tag => <span className="tag-chip" key={tag}>{tag}<button type="button" aria-label={`删除标签 ${tag}`} onClick={() => setRemoving(tag)}><X size={14} aria-hidden /></button></span>)}
      </div>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <form className="inline-add" onSubmit={e => { e.preventDefault(); if (name.trim()) void run(async () => { await api('/tags', { method: 'POST', json: { name: name.trim() } }); setName(''); return '已添加标签'; }); }}>
        <input aria-label="新标签" placeholder="如：宵夜救命" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
        <Button type="submit" variant="soft" disabled={!name.trim()}>添加</Button>
      </form>
      <details className="merge">
        <summary>合并同义标签</summary>
        <TagPicker label="把这个标签" value={from} options={all} onChange={setFrom} />
        <TagPicker label="合并为" value={to} options={all} onChange={setTo} />
        <Button variant="soft" disabled={!from || !to || from === to} onClick={() => void run(async () => { const r = await api<{ changed: number }>('/tags/merge', { method: 'POST', json: { from, to } }); setFrom(''); setTo(''); return `已合并，更新了 ${r.changed} 条记录`; })}>合并</Button>
      </details>
      {removing && <ConfirmDialog title={`删除标签「${removing}」？`} confirmLabel="删除标签" cancelLabel="取消" danger
        onConfirm={() => { const tag = removing; setRemoving(null); void run(async () => { await api(`/tags/${encodeURIComponent(tag)}`, { method: 'DELETE' }); return '已删除标签'; }); }} onCancel={() => setRemoving(null)}>
        会从 {impact(removing)} 条店铺和菜品记录里移除这个标签，无法恢复。
      </ConfirmDialog>}
    </section>
  );
}

export function Manage() {
  return <>
    <PageHead title="人物与标签" back="/me" />
    <PeopleCard />
    <TagsCard />
  </>;
}
