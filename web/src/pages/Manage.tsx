import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Eye, EyeOff, Pencil, Plus, Trash2, X } from 'lucide-react';
import { ApiError, api, message, type Dish, type Person, type Restaurant, type TagGroup } from '../api.js';
import { Button, Chip, ConfirmDialog, Field, LoadState, Notice, PageHead, TextPromptDialog, useLoad } from '../components/Ui.js';

function IconButton({ label, disabled, accent, danger, onClick, children }: { label: string; disabled?: boolean; accent?: boolean; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={`icon-btn${accent ? ' is-accent' : ''}${danger ? ' is-danger' : ''}`} aria-label={label} title={label} disabled={disabled} onClick={onClick}>{children}</button>;
}

function PeopleCard() {
  const people = useLoad(() => api<Person[]>('/people?archived=include'), []);
  /** 顺序以服务端为准（含手动调整后的排序），不再按创建时间重排。 */
  const peopleList = people.data ?? [];
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(''), [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [destroying, setDestroying] = useState<Person | null>(null);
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
      <div className="card-head">
        <h2 className="card-title" id="people-title">人物</h2>
        {people.data && <span className="muted small">{peopleList.length} 人</span>}
      </div>
      <p className="muted small people-hint">顺序决定评价里名字的排列；隐藏后不再出现在评价选项里，历史评价保留。彻底删除会连同 TA 的历史评价一起删掉。</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!people.data ? <LoadState error={people.error} onRetry={people.reload} /> : peopleList.length === 0
        ? <p className="muted small people-empty">还没有人物，先在下面添加一位。</p>
        : (
          <ul className="plain-list people-list">
            {peopleList.map((p, index) => (
              <li key={p.id} className={`person-row${p.archived ? ' is-archived' : ''}`}>
                <span className="person-avatar" aria-hidden>{p.name.slice(0, 1)}</span>
                {editing === p.id
                  ? <input className="person-name-input" aria-label={`${p.name}的名字`} value={draft} maxLength={60} autoFocus onChange={e => setDraft(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void run(() => api(`/people/${p.id}`, { method: 'PUT', json: { name: draft, version: p.version } })).then(() => setEditing('')); } }} />
                  : <span className="person-name">{p.name}</span>}
                {p.archived && <span className="badge">已隐藏</span>}
                <div className="person-actions">
                  {editing === p.id
                    ? <>
                        <IconButton label={`保存${p.name}`} accent onClick={() => void run(() => api(`/people/${p.id}`, { method: 'PUT', json: { name: draft, version: p.version } })).then(() => setEditing(''))}><Check size={18} aria-hidden /></IconButton>
                        <IconButton label="取消改名" onClick={() => setEditing('')}><X size={18} aria-hidden /></IconButton>
                      </>
                    : <>
                        {!p.archived && <>
                          <IconButton label={`${p.name}上移`} disabled={index === 0} onClick={() => move(p.id, -1)}><ChevronUp size={18} aria-hidden /></IconButton>
                          <IconButton label={`${p.name}下移`} disabled={index === peopleList.length - 1} onClick={() => move(p.id, 1)}><ChevronDown size={18} aria-hidden /></IconButton>
                        </>}
                        <IconButton label={`重命名${p.name}`} onClick={() => { setEditing(p.id); setDraft(p.name); }}><Pencil size={16} aria-hidden /></IconButton>
                        {p.archived
                          ? <>
                              <IconButton label={`恢复${p.name}`} accent onClick={() => void run(() => api(`/people/${p.id}`, { method: 'PUT', json: { archived: false, version: p.version } }))}><EyeOff size={17} aria-hidden /></IconButton>
                              <IconButton label={`彻底删除${p.name}`} danger onClick={() => setDestroying(p)}><Trash2 size={16} aria-hidden /></IconButton>
                            </>
                          : <IconButton label={`隐藏${p.name}`} onClick={() => void run(() => api(`/people/${p.id}`, { method: 'DELETE' }))}><Eye size={17} aria-hidden /></IconButton>}
                      </>}
                </div>
              </li>
            ))}
          </ul>
        )}
      <form className="inline-add people-add" onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) void run(async () => { await api('/people', { method: 'POST', json: { name: name.trim() } }); setName(''); }); }}>
        <input aria-label="新人物名字" placeholder="如：女朋友、小王" value={name} maxLength={60} onChange={e => setName(e.target.value)} />
        <Button type="submit" disabled={!name.trim()}>添加</Button>
      </form>
      {destroying && <ConfirmDialog title={`彻底删除「${destroying.name}」？`} confirmLabel="彻底删除" cancelLabel="取消" danger
        onConfirm={() => { const person = destroying; setDestroying(null); void run(() => api(`/people/${person.id}/permanent`, { method: 'DELETE' })); }}
        onCancel={() => setDestroying(null)}>
        {destroying.name}的历史评价会一起删除，无法恢复。
      </ConfirmDialog>}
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
  const [adding, setAdding] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const all = [...new Set((groups.data ?? []).flatMap(g => g.names))];
  const custom = groups.data?.find(g => g.category === '我的标签')?.names ?? [];
  const impact = (tag: string) => (shops.data ?? []).filter(s => s.tags.includes(tag)).length + (dishes.data ?? []).filter(d => d.tags.includes(tag)).length;
  /** 成功提示停留几秒后自动收起，避免一直挂在卡片里。 */
  useEffect(() => {
    if (msg?.tone !== 'ok') return;
    const timer = window.setTimeout(() => setMsg(null), 3200);
    return () => window.clearTimeout(timer);
  }, [msg]);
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
      <div className="card-head">
        <h2 className="card-title" id="tags-title">标签</h2>
        {custom.length > 0 && <span className="muted small">{custom.length} 个自定义</span>}
      </div>
      <p className="muted small tags-hint">自定义标签会加到店铺和菜品的标签选项里。</p>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div className="tag-manage">
        {custom.map(tag => <span className="tag-chip" key={tag}>{tag}<button type="button" aria-label={`删除标签 ${tag}`} onClick={() => setRemoving(tag)}><X size={14} aria-hidden /></button></span>)}
        <button type="button" className="chip chip-add tag-add" onClick={() => setAdding(true)}><Plus size={14} aria-hidden />新建标签</button>
      </div>
      {custom.length === 0 && <p className="muted small tag-empty">还没有自定义标签，店铺和菜品只能选内置标签。</p>}
      {adding && <TextPromptDialog title="新建标签" label="标签名" placeholder="如：宵夜救命" maxLength={40} confirmLabel="添加"
        onConfirm={tag => { setAdding(false); void run(async () => { await api('/tags', { method: 'POST', json: { name: tag } }); return '已添加标签'; }); }}
        onCancel={() => setAdding(false)} />}
      <details className="merge">
        <summary>合并同义标签<ChevronDown className="chev" size={16} aria-hidden /></summary>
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
    <PageHead title="人物与标签" back="/me" sub="评价里的名字，和店铺、菜品的标签" />
    <PeopleCard />
    <TagsCard />
  </>;
}
