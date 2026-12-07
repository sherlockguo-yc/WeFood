import { useCallback, useEffect, useState } from 'react';
import { Store, UserRound, Utensils } from 'lucide-react';
import { api, message, onUnauthorized, setCsrf, type UserInfo } from './api.js';
import { adoptHome, initHome, type HomeLocation } from './home.js';
import { navigate, useLocation } from './router.js';
import { Button, Empty, Link, Notice } from './components/Ui.js';
import { BrandLogo } from './components/BrandLogo.js';
import { AuthPage } from './pages/Auth.js';
import { Discover } from './pages/Discover.js';
import { RestaurantPage } from './pages/Restaurant.js';
import { RestaurantMapPage } from './pages/RestaurantMap.js';
import { RestaurantEditPage } from './pages/RestaurantEdit.js';
import { DishEditPage } from './pages/DishEdit.js';
import { ShopList } from './pages/ShopList.js';
import { Account } from './pages/Account.js';
import { Family } from './pages/Family.js';
import { Manage } from './pages/Manage.js';
import { Shares } from './pages/Shares.js';
import { PublicShare } from './pages/PublicShare.js';
import { VoiceDraftPage, VoiceNewPage } from './pages/VoiceDraft.js';
import { DraftListPage } from './pages/DraftList.js';

type Boot = { status: 'loading' } | { status: 'error'; error: string } | { status: 'auth'; initialized: boolean } | { status: 'ready'; user: UserInfo };

export function App() {
  const loc = useLocation();
  const path = loc.split('?')[0];
  if (path.startsWith('/s/')) return <PublicShare token={decodeURIComponent(path.slice(3))} />;
  return <Private path={path} />;
}

function Private({ path }: { path: string }) {
  const [boot, setBoot] = useState<Boot>({ status: 'loading' });
  const load = useCallback(async () => {
    try {
      const s = await api<{ initialized: boolean; user: UserInfo | null; csrf: string; home: HomeLocation | null }>('/auth/status');
      setCsrf(s.csrf);
      if (s.user) await initHome(s.home);
      else adoptHome(null);
      setBoot(s.user ? { status: 'ready', user: s.user } : { status: 'auth', initialized: s.initialized });
    } catch (e) { setBoot({ status: 'error', error: message(e) }); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onUnauthorized(() => { void load(); }), [load]);

  if (boot.status === 'loading') return <div className="boot">正在打开 WeFood…</div>;
  if (boot.status === 'error') return <div className="auth"><Notice tone="error" action={<Button variant="soft" onClick={() => void load()}>重试</Button>}>{boot.error}</Notice></div>;
  if (boot.status === 'auth') return <AuthPage initialized={boot.initialized} onDone={() => void load()} />;
  if (path === '/join') return <JoinPage user={boot.user} onSignedOut={() => void load()} />;
  return <Shell user={boot.user} path={path} onSignedOut={() => void load()} />;
}

function JoinPage({ user, onSignedOut }: { user: UserInfo; onSignedOut: () => void }) {
  const familyToken = new URLSearchParams(location.search).get('family') ?? '';
  const family = !!familyToken;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function leave() {
    setBusy(true); setError('');
    try { await api('/auth/logout', { method: 'POST' }); onSignedOut(); }
    catch (e) { setError(message(e)); setBusy(false); }
  }
  async function joinFamily() {
    setBusy(true); setError('');
    try {
      await api('/auth/family/join', { method: 'POST', json: { token: familyToken } });
      navigate('/', true);
      onSignedOut();
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  return (
    <div className="auth">
      <BrandLogo size="lg" tagline="私人食记" className="auth-logo" />
      <h1 className="auth-title">{family ? '加入家庭' : '邀请注册'}</h1>
      <Notice tone="info">{family ? `你当前已登录为 ${user.username}。可以直接用当前账号加入家庭；如果当前账号已有自己的数据，请退出后注册新账号。` : `你当前已登录为 ${user.username}。邀请链接用于创建一个独立账号，不会加入当前账号的数据。请先退出当前账号，再用这个链接注册。`}</Notice>
      {error && <Notice tone="error">{error}</Notice>}
      {family && <Button className="btn-block" disabled={busy} onClick={joinFamily}>{busy ? '正在加入…' : '用当前账号加入家庭'}</Button>}
      <Button className="btn-block" variant={family ? 'ghost' : 'primary'} disabled={busy} onClick={leave}>{family ? '退出后注册新账号' : '退出当前账号并继续'}</Button>
      <p className="center"><Link to="/" className="muted small">回到首页</Link></p>
    </div>
  );
}

const TABS = [
  { to: '/', label: '吃什么', Icon: Utensils },
  { to: '/shops', label: '店铺', Icon: Store },
  { to: '/me', label: '我的', Icon: UserRound }
];

function Shell({ user, path, onSignedOut }: { user: UserInfo; path: string; onSignedOut: () => void }) {
  const restaurant = path.match(/^\/restaurants\/([^/]+)$/);
  const restaurantMap = path.match(/^\/restaurants\/([^/]+)\/map$/);
  const shopEdit = path.match(/^\/restaurants\/([^/]+)\/edit$/);
  const dishEdit = path.match(/^\/restaurants\/([^/]+)\/dishes\/([^/]+)\/edit$/);
  const voiceDraft = path.match(/^\/voice\/drafts\/([^/]+)$/);
  let page;
  if (path === '/') page = <Discover />;
  else if (path === '/shops' || path === '/record') page = <ShopList />;
  else if (path === '/shops/new') page = <RestaurantEditPage mode="create" />;
  else if (path === '/voice') page = <VoiceNewPage />;
  else if (path === '/voice/drafts') page = <DraftListPage />;
  else if (voiceDraft) page = <VoiceDraftPage id={decodeURIComponent(voiceDraft[1])} />;
  else if (dishEdit) page = <DishEditPage restaurantId={decodeURIComponent(dishEdit[1])} dishId={decodeURIComponent(dishEdit[2])} />;
  else if (shopEdit) page = <RestaurantEditPage mode="edit" id={decodeURIComponent(shopEdit[1])} />;
  else if (restaurantMap) page = <RestaurantMapPage id={decodeURIComponent(restaurantMap[1])} />;
  else if (restaurant) page = <RestaurantPage id={decodeURIComponent(restaurant[1])} />;
  else if (path === '/me/family') page = <Family user={user} />;
  else if (path === '/me/manage') page = <Manage />;
  else if (path === '/me') page = <Account user={user} onSignedOut={onSignedOut} />;
  else if (path === '/shares') page = <Shares />;
  else page = <Empty title="页面不存在"><Link to="/" className="btn btn-primary">回到首页</Link></Empty>;

  const onRestaurant = path.startsWith('/restaurants') || path.startsWith('/voice');
  const active = (to: string) => to === '/shops'
    ? path === '/shops' || path === '/record' || onRestaurant
    : to === '/'
      ? path === '/'
      : path.startsWith(to) || (to === '/me' && path.startsWith('/shares'));

  return (
    <div className="app">
      <header className="site-head"><BrandLogo /></header>
      <main className="main">{page}</main>
      <nav className="tabbar" aria-label="主导航">
        {TABS.map(({ to, label, Icon }) => (
          <Link key={to} to={to} className={`tab${active(to) ? ' is-on' : ''}`} current={active(to)}>
            <Icon size={22} aria-hidden /><span>{label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
