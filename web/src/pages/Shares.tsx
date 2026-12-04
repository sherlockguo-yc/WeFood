import { useState } from 'react';
import { Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { expiryFrom } from '../../../shared/period.js';
import { api, message, type Period, type PublicSnapshot, type Restaurant } from '../api.js';
import { BottomSheet, Button, Chip, ConfirmDialog, Field, Group, LoadState, Notice, PageHead, copyText, fmtTime, photoSrc, useLoad } from '../components/Ui.js';
import { SnapshotView } from './PublicShare.js';

type ShareView = { id: string; token: string; title: string; createdAt: string; expiresAt: string | null; status: 'active' | 'expired' | 'revoked'; restaurantCount: number };
const PRESETS: [string, Period][] = [['3 天', { unit: 'day', count: 3 }], ['7 天', { unit: 'day', count: 7 }], ['1 个月', { unit: 'month', count: 1 }], ['3 个月', { unit: 'month', count: 3 }], ['永久', { unit: 'forever', count: 1 }]];
const same = (a: Period, b: Period) => a.unit === b.unit && (a.unit === 'forever' || a.count === b.count);
const STATUS = { active: '有效', expired: '已到期', revoked: '已撤销' };
const linkOf = (token: string) => `${location.origin}/s/${token}`;

function PeriodPicker({ value, onChange, label }: { value: Period; onChange: (p: Period) => void; label: string }) {
  const [custom, setCustom] = useState(!PRESETS.some(([, p]) => same(p, value)));
  const expires = expiryFrom(value);
  const unit = value.unit === 'forever' ? 'day' : value.unit;
  return (
    <Group label={label}>
      <div className="chips">
        {PRESETS.map(([l, p]) => <Chip key={l} on={!custom && same(p, value)} onClick={() => { setCustom(false); onChange(p); }}>{l}</Chip>)}
        <Chip on={custom} onClick={() => { setCustom(true); if (value.unit === 'forever') onChange({ unit: 'day', count: 14 }); }}>自定义</Chip>
      </div>
      {custom && (
        <div className="inline-add">
          <input aria-label="自定义时长" inputMode="numeric" value={value.count} onChange={e => onChange({ unit, count: Math.max(1, Math.min(Number(e.target.value.replace(/[^\d]/g, '')) || 1, unit === 'month' ? 120 : 3650)) })} />
          <div className="chips" role="group" aria-label="时长单位">
            <Chip on={unit === 'day'} onClick={() => onChange({ unit: 'day', count: value.count })}>天</Chip>
            <Chip on={unit === 'month'} onClick={() => onChange({ unit: 'month', count: value.count })}>个月</Chip>
          </div>
        </div>
      )}
      <span className="field-hint">{expires ? `将于 ${fmtTime(expires)}（北京时间）到期` : '永久有效'}</span>
    </Group>
  );
}

function ShareItem({ s, onChanged }: { s: ShareView; onChanged: (text: string) => void }) {
  const [renewing, setRenewing] = useState(false);
  const [period, setPeriod] = useState<Period>({ unit: 'day', count: 7 });
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setError(''); try { await fn(); onChanged(ok); } catch (x) { setError(message(x)); } };
  async function copyLink() {
    setError('');
    if (await copyText(linkOf(s.token))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else setError('复制失败，请稍后重试');
  }
  return (
    <li className="share-row">
      <div className="split"><h3>{s.title}</h3><span className={`badge status-${s.status}`}>{STATUS[s.status]}</span></div>
      <p className="muted small">{s.restaurantCount} 家店 · 创建于 {fmtTime(s.createdAt)} · {s.expiresAt ? `${s.status === 'expired' ? '已于' : '将于'} ${fmtTime(s.expiresAt)} 到期` : '永久'}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {s.status !== 'revoked' && (<>
        <div className="row">
          <Button variant="soft" onClick={copyLink}><Copy size={16} aria-hidden />{copied ? '已复制' : '复制链接'}</Button>
          <a className="btn btn-ghost" href={`/s/${s.token}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden />打开</a>
          <Button variant="ghost" onClick={() => run(() => api(`/shares/${s.id}`, { method: 'PUT', json: {} }), '已按当前记录更新分享内容，有效期不变')}><RefreshCw size={16} aria-hidden />更新内容</Button>
          <Button variant="ghost" onClick={() => setRenewing(!renewing)} aria-expanded={renewing}>续期</Button>
          <Button variant="danger" onClick={() => setRevoking(true)}>撤销</Button>
        </div>
        {renewing && (
          <div className="inset">
            <PeriodPicker label="从现在起延长" value={period} onChange={setPeriod} />
            <Button variant="soft" onClick={() => run(() => api(`/shares/${s.id}/renew`, { method: 'POST', json: { period } }), '已续期')}>确认续期</Button>
          </div>
        )}
      </>)}
      {revoking && <ConfirmDialog title={`撤销「${s.title}」？`} confirmLabel="撤销分享" cancelLabel="取消" danger
        onConfirm={() => { setRevoking(false); void run(() => api(`/shares/${s.id}`, { method: 'DELETE' }), '已撤销分享'); }} onCancel={() => setRevoking(false)}>
        撤销后链接立即失效，且不能恢复。
      </ConfirmDialog>}
    </li>
  );
}

export function Shares() {
  const shares = useLoad(() => api<ShareView[]>('/shares'), []);
  const restaurants = useLoad(() => api<Restaurant[]>('/restaurants'), []);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [term, setTerm] = useState('');
  const [showPeople, setShowPeople] = useState(false);
  const [period, setPeriod] = useState<Period>({ unit: 'day', count: 7 });
  const [preview, setPreview] = useState<PublicSnapshot | null>(null);
  const [created, setCreated] = useState<ShareView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const selection = { title: title.trim(), restaurants: picked, showPeople };
  const valid = !!title.trim() && picked.length > 0;
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (x) { setError(message(x)); } finally { setBusy(false); } };
  const visible = (restaurants.data ?? []).filter(r => !term.trim() || r.name.toLowerCase().includes(term.trim().toLowerCase()));
  const close = () => { setCreating(false); setError(''); setPreview(null); };

  return (
    <>
      <PageHead title="分享管理" back="/me" action={<Button variant="soft" onClick={() => { setCreated(null); setCreating(true); }}>新建分享</Button>} />
      {notice && <Notice tone="ok">{notice}</Notice>}
      {created && (
        <Notice tone="ok">
          已生成「{created.title}」。
          <Button variant="soft" onClick={async () => setNotice(await copyText(linkOf(created.token)) ? '已复制链接' : '复制失败，请稍后重试')}><Copy size={16} aria-hidden />复制链接</Button>
        </Notice>
      )}
      <section className="card" aria-labelledby="share-list">
        <h2 className="card-title" id="share-list">已创建的分享</h2>
        {!shares.data ? <LoadState error={shares.error} onRetry={shares.reload} />
          : !shares.data.length ? <p className="muted small">还没有分享。</p>
          : <ul className="list">{shares.data.map(s => <ShareItem key={s.id} s={s} onChanged={text => { setNotice(text); shares.reload(); }} />)}</ul>}
      </section>

      <BottomSheet open={creating} onClose={close} title="新建分享" label="新建分享"
        footer={<>
          <Button variant="ghost" disabled={!valid || busy} onClick={() => run(async () => setPreview(await api<PublicSnapshot>('/shares/preview', { method: 'POST', json: selection })))}>预览</Button>
          <Button disabled={!valid || busy} onClick={() => run(async () => {
            const s = await api<ShareView>('/shares', { method: 'POST', json: { ...selection, period } });
            setCreated(s); setPreview(null); setTitle(''); setPicked([]); setTerm(''); shares.reload(); close();
          })}>{busy ? '处理中…' : '生成分享'}</Button>
        </>}>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="分享标题"><input maxLength={80} value={title} onChange={e => { setTitle(e.target.value); setPreview(null); }} /></Field>
        <Group label="选择店铺">
          {!restaurants.data ? <LoadState error={restaurants.error} onRetry={restaurants.reload} />
            : restaurants.data.length === 0 ? <p className="muted small">还没有店铺可以分享。</p>
            : <>
              <input aria-label="筛选店铺" value={term} onChange={e => setTerm(e.target.value)} placeholder="输入店名筛选" />
              <div className="chips scroll-chips">{visible.map(r => <Chip key={r.id} on={picked.includes(r.id)} onClick={() => { setPicked(picked.includes(r.id) ? picked.filter(x => x !== r.id) : [...picked, r.id]); setPreview(null); }}>{r.name}</Chip>)}</div>
              {!visible.length && <p className="muted small">没有匹配的店铺。</p>}
              {picked.length > 0 && <p className="muted small">已选 {picked.length} 家</p>}
            </>}
        </Group>
        <label className="check"><input type="checkbox" checked={showPeople} onChange={e => { setShowPeople(e.target.checked); setPreview(null); }} />显示评价人的名字</label>
        <PeriodPicker label="有效期" value={period} onChange={p => { setPeriod(p); setPreview(null); }} />
        {preview && (
          <section className="preview" aria-labelledby="preview-title">
            <h2 className="section-title" id="preview-title">{preview.title}</h2>
            <SnapshotView data={preview} photoSrc={photoSrc} />
          </section>
        )}
      </BottomSheet>
    </>
  );
}
