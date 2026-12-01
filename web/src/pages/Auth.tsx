import { useState, type FormEvent } from 'react';
import { api, message, setCsrf, type UserInfo } from '../api.js';
import { navigate } from '../router.js';
import { Button, Field, Notice } from '../components/Ui.js';
import { BrandLogo } from '../components/BrandLogo.js';

const deviceName = () => {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /MicroMessenger/i.test(ua) ? '微信' : /Edg(?:A|iOS)?\//i.test(ua) ? 'Edge' : /OPR\//i.test(ua) ? 'Opera' : /SamsungBrowser/i.test(ua) ? '三星浏览器' : /FxiOS|Firefox/i.test(ua) ? 'Firefox' : /CriOS|Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : '浏览器';
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return [os, browser, standalone ? '主屏幕应用' : ''].filter(Boolean).join(' · ');
};

const clientId = () => {
  try {
    const key = 'wefood_client_id';
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(key, id);
    return id;
  } catch { return ''; }
};

export function AuthPage({ initialized, onDone }: { initialized: boolean; onDone: () => void }) {
  const params = new URLSearchParams(location.search);
  const invite = params.get('invite') ?? '';
  const familyInvite = params.get('family') ?? '';
  const inviteLink = !!(familyInvite || invite);
  const [loginMode, setLoginMode] = useState(false);
  const kind = inviteLink ? (loginMode ? 'login' : 'register') : initialized ? 'login' : 'setup';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = kind === 'setup' ? '初始化 WeFood' : kind === 'register' ? (familyInvite ? '加入家庭' : '加入 WeFood') : '登录 WeFood';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api<{ csrf: string; user: UserInfo }>(`/auth/${kind}`, { method: 'POST', json: { username, password, device: deviceName(), clientId: clientId(), setupToken, invite, familyInvite } });
      setCsrf(r.csrf);
      if (kind === 'register' && inviteLink) navigate('/', true);
      onDone();
    } catch (x) { setError(message(x)); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <BrandLogo size="lg" tagline="私人食记" className="auth-logo" />
      <h1 className="auth-title">{title}</h1>
      {familyInvite && <Notice tone="info">{loginMode ? '登录后会回到家庭邀请页，再确认加入。' : '注册后会加入邀请人的家庭，共享店铺、菜品和评价。'}</Notice>}
      <form className="card" onSubmit={submit}>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="用户名" hint="2-60 个字符，可用中文、字母、数字、下划线">
          <input name="username" autoComplete="username" required minLength={2} maxLength={60} value={username} onChange={e => setUsername(e.target.value)} />
        </Field>
        <Field label="密码" hint={kind === 'login' ? undefined : '至少 10 个字符'}>
          <input name="password" type="password" autoComplete={kind === 'login' ? 'current-password' : 'new-password'} required minLength={kind === 'login' ? 1 : 10} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} />
        </Field>
        {kind === 'setup' && (
          <Field label="初始化令牌" hint="查看本机运行 WeFood 的终端输出">
            <input name="setup-token" autoComplete="off" required value={setupToken} onChange={e => setSetupToken(e.target.value)} />
          </Field>
        )}
        <Button type="submit" className="btn-block" disabled={busy}>{busy ? '请稍候…' : kind === 'setup' ? '创建账号' : kind === 'register' ? '注册并登录' : '登录'}</Button>
        {inviteLink && <Button type="button" variant="ghost" className="btn-block" onClick={() => { setLoginMode(v => !v); setError(''); }}>{loginMode ? '没有账号？注册新账号' : '已有账号？登录后加入'}</Button>}
      </form>
    </div>
  );
}
