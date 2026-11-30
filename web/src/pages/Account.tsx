import { useState } from 'react';
import { ChevronRight, Download, KeyRound, LogOut, Share2, Smartphone, UserPlus, Users } from 'lucide-react';
import { api, message, type UserInfo } from '../api.js';
import { Button, Field, Link, LoadState, Notice, PageHead, fmtTime, useLoad, yuan } from '../components/Ui.js';

type Session = { id: string; device: string; createdAt: number; lastSeen: number; current: boolean };
type Stats = { totalMeals: number; monthly: { month: string; count: number }[]; modes: { dineIn: number; takeaway: number }; topRestaurants: { id: string; name: string; count: number }[]; againDishes: number; unratedMeals: number; amount: { total: number; withAmount: number; missing: number }; range: { from: string; to: string } | null };

function StatsCard() {
  const s = useLoad(() => api<Stats>('/stats'), []);
  if (!s.data) return (
    <section className="card" aria-labelledby="stats-title">
      <h2 className="card-title" id="stats-title">回顾</h2>
      <LoadState error={s.error} onRetry={s.reload} />
    </section>
  );
  const d = s.data;
  const max = Math.max(1, ...d.monthly.map(m => m.count));
  return (
    <section className="card" aria-labelledby="stats-title">
      <div className="card-head">
        <h2 className="card-title" id="stats-title">回顾</h2>
        <Link to="/record" className="muted small">全部记录</Link>
      </div>
      {d.totalMeals === 0 ? <p className="muted small">还没有就餐记录。</p> : (<>
        <div className="stat-grid">
          <div className="stat"><b>{d.totalMeals}</b><span>已记录的就餐</span></div>
          <div className="stat"><b>{d.againDishes}</b><span>想再吃的菜</span></div>
          <div className="stat"><b>{d.modes.dineIn} / {d.modes.takeaway}</b><span>堂食 / 外卖</span></div>
          <div className="stat"><b>{d.unratedMeals}</b><span>还没评价的记录</span></div>
        </div>
        <div className="bars" aria-label="近 12 个月就餐次数">
          {d.monthly.map(m => <div key={m.month} className="bar" style={{ height: `${(m.count / max) * 100}%` }} title={`${m.month}：${m.count} 次`} />)}
        </div>
        <div className="bar-labels" aria-hidden>{d.monthly.map(m => <span key={m.month}>{Number(m.month.slice(5))}</span>)}</div>
        {d.topRestaurants.length > 0 && <p className="small">常去：{d.topRestaurants.map(r => `${r.name}（${r.count} 次）`).join('、')}</p>}
        <p className="small muted">
          有金额的 {d.amount.withAmount} 次共 {yuan(d.amount.total)}；{d.amount.missing} 次没填金额，不计入。
          {d.range && ` 记录范围：${fmtTime(d.range.from)} 至 ${fmtTime(d.range.to)}，只统计你记下来的经历。`}
        </p>
      </>)}
    </section>
  );
}

function SecurityCard({ user, onSignedOut }: { user: UserInfo; onSignedOut: () => void }) {
  const sessions = useLoad(() => api<Session[]>('/auth/sessions'), []);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [invite, setInvite] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const fail = (x: unknown) => setMsg({ tone: 'error', text: message(x) });
  const sessionMeta = sessions.data ? `${sessions.data.length} 台` : sessions.error ? '加载失败' : '…';

  return (
    <section className="card" aria-labelledby="sec-title">
      <h2 className="card-title" id="sec-title">账号与安全</h2>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <ul className="settings">
        <li>
          <details>
            <summary>
              <Smartphone size={18} aria-hidden />
              <span>登录设备</span>
              <span className="setting-meta">{sessionMeta}</span>
              <ChevronRight className="chev" size={18} aria-hidden />
            </summary>
            <div className="settings-body">
              {!sessions.data ? <LoadState error={sessions.error} onRetry={sessions.reload} /> : (
                <ul className="plain-list">
                  {sessions.data.map(s => (
                    <li key={s.id} className="split">
                      <div>
                        <strong>{s.device}</strong>{s.current && <span className="badge">这台设备</span>}
                        <p className="muted small">最近使用 {fmtTime(s.lastSeen)}</p>
                      </div>
                      {!s.current && <Button variant="ghost" onClick={async () => { try { await api(`/auth/sessions/${s.id}`, { method: 'DELETE' }); sessions.reload(); } catch (x) { fail(x); } }}>移除</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        </li>
        <li>
          <details>
            <summary>
              <KeyRound size={18} aria-hidden />
              <span>修改密码</span>
              <ChevronRight className="chev" size={18} aria-hidden />
            </summary>
            <div className="settings-body">
              <form onSubmit={async e => { e.preventDefault(); try { await api('/auth/password', { method: 'POST', json: { current, password: next } }); onSignedOut(); } catch (x) { fail(x); } }}>
                <Field label="原密码"><input type="password" autoComplete="current-password" required value={current} onChange={e => setCurrent(e.target.value)} /></Field>
                <Field label="新密码" hint="至少 10 个字符；修改后所有设备需要重新登录"><input type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={next} onChange={e => setNext(e.target.value)} /></Field>
                <Button type="submit" variant="soft">修改密码</Button>
              </form>
            </div>
          </details>
        </li>
        {user.role === 'admin' && (
          <li>
            <details>
              <summary>
                <UserPlus size={18} aria-hidden />
                <span>邀请朋友注册</span>
                <ChevronRight className="chev" size={18} aria-hidden />
              </summary>
              <div className="settings-body">
                <p className="muted small">朋友会得到自己独立的账号和数据；邀请 7 天内有效，只能用一次。</p>
                {invite ? <Field label="邀请链接"><input readOnly value={invite} onFocus={e => e.target.select()} /></Field>
                  : <Button variant="soft" onClick={async () => { try { const r = await api<{ token: string }>('/auth/invites', { method: 'POST' }); setInvite(`${location.origin}/join?invite=${r.token}`); } catch (x) { fail(x); } }}>生成邀请链接</Button>}
              </div>
            </details>
          </li>
        )}
      </ul>
      <Button variant="danger" className="btn-block logout" onClick={async () => { try { await api('/auth/logout', { method: 'POST' }); onSignedOut(); } catch (x) { fail(x); } }}><LogOut size={18} aria-hidden />退出这台设备</Button>
    </section>
  );
}

export function Account({ user, onSignedOut }: { user: UserInfo; onSignedOut: () => void }) {
  return (
    <>
      <PageHead title="我的" sub="账号、设备与数据" />

      <section className="card profile" aria-labelledby="me-name">
        <div className="profile-head">
          <span className="avatar" aria-hidden>{user.username.slice(0, 1).toUpperCase()}</span>
          <div>
            <h2 id="me-name">{user.username}</h2>
            <p className="muted small">{user.role === 'admin' ? '管理员' : '成员'} · 已登录</p>
          </div>
        </div>
        <div className="quick-list">
          <Link to="/shares" className="quick-link"><Share2 size={18} aria-hidden /><span>分享管理</span><ChevronRight className="chev" size={18} aria-hidden /></Link>
          <a className="quick-link" href="/api/export" download><Download size={18} aria-hidden /><span>导出数据</span><ChevronRight className="chev" size={18} aria-hidden /></a>
        </div>
      </section>

      <SecurityCard user={user} onSignedOut={onSignedOut} />

      <section className="card" aria-labelledby="manage-title">
        <h2 className="card-title" id="manage-title">数据管理</h2>
        <p className="muted small">口味人物和标签会影响记录与推荐。</p>
        <div className="quick-list">
          <Link to="/me/manage" className="quick-link"><Users size={18} aria-hidden /><span>口味人物与标签</span><ChevronRight className="chev" size={18} aria-hidden /></Link>
        </div>
      </section>

      <StatsCard />
    </>
  );
}
