import { useState } from 'react';
import { ChevronRight, Download, House, KeyRound, LogOut, MapPin, Share2, Smartphone, Users } from 'lucide-react';
import { api, message, type Restaurant, type UserInfo } from '../api.js';
import { Button, Field, Link, LoadState, Notice, fmtTime, useLoad } from '../components/Ui.js';
import { clearHome, getHome, setHome, type HomeLocation } from '../home.js';
import { LocationPickerPage, type PickedPlace } from '../components/LocationPickerPage.js';

type Session = { id: string; device: string; createdAt: number; lastSeen: number; current: boolean };

function SecurityCard({ onSignedOut }: { onSignedOut: () => void }) {
  const sessions = useLoad(() => api<Session[]>('/auth/sessions'), []);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const fail = (x: unknown) => setMsg({ tone: 'error', text: message(x) });
  const sessionMeta = sessions.data ? `${sessions.data.length} 个` : sessions.error ? '加载失败' : '…';

  return (
    <section className="card" aria-labelledby="sec-title">
      <h2 className="card-title" id="sec-title">账号与安全</h2>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <ul className="settings">
        <li>
          <details>
            <summary>
              <Smartphone size={18} aria-hidden />
              <span>登录会话</span>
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
                        <p className="muted small">登录于 {fmtTime(s.createdAt)} · 最近使用 {fmtTime(s.lastSeen)}</p>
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
      </ul>
      <Button variant="ghost" className="btn-block logout" onClick={async () => { try { await api('/auth/logout', { method: 'POST' }); onSignedOut(); } catch (x) { fail(x); } }}><LogOut size={18} aria-hidden />退出这台设备</Button>
    </section>
  );
}

function HomeLocationCard() {
  const [home, setHomeState] = useState<HomeLocation | null>(() => getHome());
  const shops = useLoad(() => api<Restaurant[]>('/restaurants?archived=include&limit=1000'), []);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const initial = home?.location ?? shops.data?.find(r => r.location)?.location ?? null;
  function save(picked: PickedPlace) {
    const next = { address: picked.address, location: picked.location };
    setHome(next);
    setHomeState(next);
    setOpen(false);
    setNotice('已保存默认位置');
  }
  function remove() {
    clearHome();
    setHomeState(null);
    setNotice('已清除默认位置');
  }
  return <section className="card" aria-labelledby="home-title">
    <h2 className="card-title" id="home-title">默认位置</h2>
    <p className="muted small">定位失败时，地图会从这里附近开始搜索。保存在这台设备。</p>
    {notice && <Notice tone="ok">{notice}</Notice>}
    {home ? <p className="meta"><MapPin size={16} aria-hidden />{home.address}</p> : <p className="muted small">尚未设置</p>}
    <div className="row">
      <Button variant="soft" onClick={() => { setNotice(''); setOpen(true); }}>{home ? '修改默认位置' : '设置默认位置'}</Button>
      {home && <Button variant="ghost" onClick={remove}>清除</Button>}
    </div>
    {open && <LocationPickerPage title="设置默认位置" initialLocation={initial}
      onClose={() => setOpen(false)} onApply={save} />}
  </section>;
}

export function Account({ user, onSignedOut }: { user: UserInfo; onSignedOut: () => void }) {
  return (
    <>
      <section className="card" aria-labelledby="me-name">
        <div className="profile-head">
          <span className="avatar" aria-hidden>{user.username.slice(0, 1).toUpperCase()}</span>
          <div>
            <h2 id="me-name">{user.username}</h2>
            <p className="muted small">{user.role === 'admin' ? '管理员' : '成员'} · 已登录</p>
          </div>
        </div>
      </section>

      <HomeLocationCard />

      <section className="card" aria-labelledby="manage-title">
        <h2 className="card-title" id="manage-title">数据管理</h2>
        <div className="quick-list">
          <Link to="/me/family" className="quick-link"><House size={18} aria-hidden /><span>家庭管理</span><ChevronRight className="chev" size={18} aria-hidden /></Link>
          <Link to="/shares" className="quick-link"><Share2 size={18} aria-hidden /><span>分享管理</span><ChevronRight className="chev" size={18} aria-hidden /></Link>
          <Link to="/me/manage" className="quick-link"><Users size={18} aria-hidden /><span>人物与标签</span><ChevronRight className="chev" size={18} aria-hidden /></Link>
          <a className="quick-link" href="/api/export" download><Download size={18} aria-hidden /><span>导出数据</span><ChevronRight className="chev" size={18} aria-hidden /></a>
        </div>
      </section>

      <SecurityCard onSignedOut={onSignedOut} />
    </>
  );
}
