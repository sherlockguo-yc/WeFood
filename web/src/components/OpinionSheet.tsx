import { useEffect, useState } from 'react';
import { api, message, newKey, type Dish, type Feeling, type Opinion, type Person } from '../api.js';
import { BottomSheet, Button, Chip, ConfirmDialog, Field, FeelingPicker, Group, Notice } from './Ui.js';

export type OpinionTarget = { kind: 'shop' } | { kind: 'dish'; dish: Dish };

/** 记住上次评价的人，下次打开抽屉默认选中他，而不是每次都回到第一个人。 */
let lastPersonId: string | null = null;

export function OpinionSheet({ open, target, restaurantId, people, opinions, brandName, onClose, onSaved, onCleared }: {
  open: boolean; target: OpinionTarget | null; restaurantId: string; people: Person[]; opinions: Opinion[]; brandName?: string;
  onClose: () => void; onSaved: (saved: Opinion[]) => void; onCleared: (removedId: string) => void;
}) {
  const active = people.filter(p => !p.archived);
  const targetId = target?.kind === 'dish' ? target.dish.id : '';
  const title = target?.kind === 'dish' ? `${target.dish.name}${target.dish.variant ? `（${target.dish.variant}）` : ''}` : '店铺整体评价';
  const find = (pid: string) => opinions.find(o => o.personId === pid && (targetId ? o.dishId === targetId : !o.dishId && o.restaurantId === restaurantId));
  const [personId, setPersonId] = useState('');
  const [also, setAlso] = useState<string[]>([]);
  const [rating, setRating] = useState<{ feeling: Feeling | null; again: boolean | null }>({ feeling: null, again: null });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) return;
    /** 默认顺序：上次评价的人 → 名为「我」的本人 → 列表第一位。 */
    const preferred = active.find(p => p.id === lastPersonId) ?? active.find(p => p.name === '我') ?? active[0];
    setPersonId(preferred?.id ?? ''); setAlso([]); setError(''); setConfirmClear(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetId]);

  useEffect(() => {
    if (!open || !personId) return;
    const existing = find(personId);
    setRating({ feeling: existing?.feeling ?? null, again: existing?.again ?? null });
    setNote(existing?.note ?? '');
    setAlso([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, personId, targetId]);

  const existing = personId ? find(personId) : undefined;
  /** 「也记给」只列还没评过的人，避免静默覆盖别人已有的不同评价。 */
  const others = active.filter(p => p.id !== personId && !find(p.id));
  const pname = active.find(p => p.id === personId)?.name ?? '';

  async function save() {
    if (!personId) return;
    if (rating.feeling === null && rating.again === null && !note.trim()) { setError('请至少选择一种感受或写一句评价'); return; }
    setBusy(true); setError('');
    const saved: Opinion[] = [];
    try {
      for (const pid of [personId, ...also]) {
        const current = find(pid);
        saved.push(await api<Opinion>('/opinions', { method: 'POST', key: newKey(), json: { restaurantId, personId: pid, ...(targetId ? { dishId: targetId } : {}), ...(current ? { version: current.version } : {}), ...rating, note: note.trim() } }));
      }
      lastPersonId = personId;
      onSaved(saved);
    } catch (x) { setError(message(x)); }
    finally { setBusy(false); }
  }

  async function clear() {
    if (!existing) return;
    setBusy(true); setError('');
    try { await api(`/opinions/${existing.id}`, { method: 'DELETE' }); setConfirmClear(false); onCleared(existing.id); }
    catch (x) { setError(message(x)); }
    finally { setBusy(false); }
  }

  return <>
    <BottomSheet open={open && !!target} onClose={onClose} title={title} label={`评价：${title}`}
      footer={<>
        <Button disabled={busy || !personId} onClick={() => void save()}>{busy ? '保存中…' : also.length ? `保存给 ${also.length + 1} 个人` : '保存评价'}</Button>
        {existing && <Button variant="ghost" disabled={busy} onClick={() => setConfirmClear(true)}>清除评价</Button>}
      </>}>
      {error && <Notice tone="error">{error}</Notice>}
      <Group label="谁的感受">
        <div className="chips">{active.map(p => <Chip key={p.id} on={p.id === personId} onClick={() => setPersonId(p.id)}>{p.name}</Chip>)}</div>
      </Group>
      {others.length > 0 && <Group label="也记给（还没评过的人）">
        <div className="chips">{others.map(p => <Chip key={p.id} on={also.includes(p.id)} onClick={() => setAlso(x => x.includes(p.id) ? x.filter(i => i !== p.id) : [...x, p.id])}>{p.name}</Chip>)}</div>
      </Group>}
      <FeelingPicker name={pname} feeling={rating.feeling} again={rating.again} onChange={setRating} />
      <p className="field-hint">{target?.kind === 'dish' ? (brandName ? `这条菜品评价会同步到「${brandName}」所有分店。` : '只对这家店的这道菜生效。') : '店铺整体评价只对这家分店生效。'}</p>
      <Field label="一句话（可选）">
        <textarea rows={2} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} placeholder="写下这次的具体感受" />
      </Field>
    </BottomSheet>
    {confirmClear && <ConfirmDialog title="清除这条评价？" confirmLabel="清除评价" cancelLabel="保留" danger onConfirm={() => void clear()} onCancel={() => setConfirmClear(false)}>
      {pname} 对「{title}」的评价会被删除，之后可以重新评价。
    </ConfirmDialog>}
  </>;
}
