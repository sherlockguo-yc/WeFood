import { useState } from 'react';
import { api, message, type VoiceDraft } from '../api.js';
import { Button, ConfirmDialog, Empty, Link, LoadState, Notice, PageHead, fmtTime, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';

export function DraftListPage() {
  const list = useLoad(() => api<VoiceDraft[]>('/voice/drafts'), []);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [discarding, setDiscarding] = useState<VoiceDraft | null>(null);

  async function discard(draft: VoiceDraft) {
    setBusyId(draft.id); setError('');
    try { await api(`/voice/drafts/${encodeURIComponent(draft.id)}`, { method: 'DELETE' }); list.reload(); }
    catch (x) { setError(message(x)); }
    finally { setBusyId(''); setDiscarding(null); }
  }

  return <>
    <PageHead title="未完成的草稿" back="/shops" />
    {error && <Notice tone="error">{error}</Notice>}
    {!list.data ? <LoadState error={list.error} onRetry={list.reload} />
      : list.data.length ? <ol className="list">{list.data.map(draft => <li key={draft.id}>
        <div className="card result">
          <div className="result-body">
            <h2>{draft.restaurant.name || '（还没识别出店名）'}</h2>
            {draft.restaurant.address && <p className="muted small">{draft.restaurant.address}</p>}
            <p className="muted small">{draft.dishes.length} 道菜 · {draft.opinions.length} 条评价 · {fmtTime(draft.updatedAt)}</p>
          </div>
          <div className="row">
            <Button variant="soft" onClick={() => navigate(`/voice/drafts/${encodeURIComponent(draft.id)}`)}>继续修改</Button>
            <Button variant="ghost" disabled={busyId === draft.id} onClick={() => setDiscarding(draft)}>丢弃</Button>
          </div>
        </div>
      </li>)}</ol>
        : <Empty title="没有未完成的草稿"><Link to="/voice" className="btn btn-primary">语音记一笔</Link></Empty>}
    {discarding && <ConfirmDialog title="丢弃这份草稿？" confirmLabel="丢弃" cancelLabel="保留" danger onConfirm={() => void discard(discarding)} onCancel={() => setDiscarding(null)}>
      丢弃后无法恢复。
    </ConfirmDialog>}
  </>;
}
