import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { ApiError, api, message, type Person, type TagGroup } from '../api.js';
import { Button, Field, LoadState, Notice, PageHead, useLoad } from '../components/Ui.js';

function PeopleCard() {
  const people = useLoad(() => api<Person[]>('/people?archived=include'), []);
  const peopleList = [...(people.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<Record<string, string>>({});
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
  return (
    <section className="card" aria-labelledby="people-title">
      <h2 className="card-title" id="people-title">人物</h2>
      {error && <Notice tone="error">{error}</Notice>}
      {!people.data ? <LoadState error={people.error} onRetry={people.reload} /> : (
        <ul className="plain-list">
          {peopleList.map(p => (
            <li key={p.id} className="split">
              <input aria-label={`${p.name}的名字`} value={edit[p.id] ?? p.name} maxLength={60} onChange={e => setEdit({ ...edit, [p.id]: e.target.value })} />
              <div className="row">
                {(edit[p.id] ?? p.name) !== p.name && <Button variant="soft" onClick={() => run(() => api(`/people/${p.id}`, { method: 'PUT', json: { name: edit[p.id], version: p.version } }))}>保存</Button>}
                {p.archived
                  ? <Button variant="ghost" onClick={() => run(() => api(`/people/${p.id}`, { method: 'PUT', json: { archived: false, version: p.version } }))}>恢复</Button>
                  : <Button variant="ghost" onClick={() => run(() => api(`/people/${p.id}`, { method: 'DELETE' }))}>归档</Button>}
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

function TagsCard() {
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const all = [...new Set((groups.data ?? []).flatMap(g => g.names))];
  const custom = groups.data?.find(g => g.category === '我的标签')?.names ?? [];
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
  const removeTag = (tag: string) => {
    if (!confirm(`删除标签「${tag}」？会从所有店铺和菜品中移除。`)) return;
    void run(async () => { await api(`/tags/${encodeURIComponent(tag)}`, { method: 'DELETE' }); return '已删除标签'; });
  };
  return (
    <section className="card" aria-labelledby="tags-title">
      <h2 className="card-title" id="tags-title">标签</h2>
      {custom.length > 0 && <div className="tag-manage">
        {custom.map(tag => <span className="tag-chip" key={tag}>{tag}<button type="button" aria-label={`删除标签 ${tag}`} onClick={() => removeTag(tag)}><X size={14} aria-hidden /></button></span>)}
      </div>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <form className="inline-add" onSubmit={e => { e.preventDefault(); if (name.trim()) void run(async () => { await api('/tags', { method: 'POST', json: { name: name.trim() } }); setName(''); return '已添加标签'; }); }}>
        <input aria-label="新标签" placeholder="如：宵夜救命" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
        <Button type="submit" variant="soft" disabled={!name.trim()}>添加</Button>
      </form>
      <details className="merge">
        <summary>合并同义标签</summary>
        <Field label="把这个标签"><select value={from} onChange={e => setFrom(e.target.value)}><option value="">选择</option>{all.map(t => <option key={t}>{t}</option>)}</select></Field>
        <Field label="合并为"><select value={to} onChange={e => setTo(e.target.value)}><option value="">选择</option>{all.map(t => <option key={t}>{t}</option>)}</select></Field>
        <Button variant="soft" disabled={!from || !to || from === to} onClick={() => void run(async () => { const r = await api<{ changed: number }>('/tags/merge', { method: 'POST', json: { from, to } }); return `已合并，更新了 ${r.changed} 条记录`; })}>合并</Button>
      </details>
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
