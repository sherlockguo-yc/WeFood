import { useCallback, useEffect, useState } from 'react';
import { PenLine, UserRound, Utensils } from 'lucide-react';
import { api, message, onUnauthorized, setCsrf, type UserInfo } from './api.js';
import { useLocation } from './router.js';
import { Button, Empty, Link, Notice } from './components/Ui.js';
import { BrandLogo } from './components/BrandLogo.js';
import { AuthPage } from './pages/Auth.js';
import { Discover } from './pages/Discover.js';
import { RestaurantPage } from './pages/Restaurant.js';
import { Record } from './pages/Record.js';
import { RecordList } from './pages/RecordList.js';
import { Account } from './pages/Account.js';
import { Manage } from './pages/Manage.js';
import { Shares } from './pages/Shares.js';
import { PublicShare } from './pages/PublicShare.js';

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
      const s = await api<{ initialized: boolean; user: UserInfo | null; csrf: string }>('/auth/status');
      setCsrf(s.csrf);
      setBoot(s.user ? { status: 'ready', user: s.user } : { status: 'auth', initialized: s.initialized });
    } catch (e) { setBoot({ status: 'error', error: message(e) }); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onUnauthorized(() => { void load(); }), [load]);

  if (boot.status === 'loading') return <div className="boot">正在打开 WeFood…</div>;
  if (boot.status === 'error') return <div className="auth"><Notice tone="error" action={<Button variant="soft" onClick={() => void load()}>重试</Button>}>{boot.error}</Notice></div>;
  if (boot.status === 'auth') return <AuthPage initialized={boot.initialized} onDone={() => void load()} />;
  return <Shell user={boot.user} path={path} onSignedOut={() => void load()} />;
}

const TABS = [
  { to: '/', label: '吃什么', Icon: Utensils },
  { to: '/record', label: '记录', Icon: PenLine },
  { to: '/me', label: '我的', Icon: UserRound }
];

function Shell({ user, path, onSignedOut }: { user: UserInfo; path: string; onSignedOut: () => void }) {
  const restaurant = path.match(/^\/restaurants\/([^/]+)$/);
  const editMeal = path.match(/^\/record\/([^/]+)\/edit$/);
  let page;
  if (path === '/') page = <Discover />;
  else if (path === '/record') page = <RecordList />;
  else if (path === '/record/new') page = <Record />;
  else if (editMeal) page = <Record mealId={decodeURIComponent(editMeal[1])} />;
  else if (restaurant) page = <RestaurantPage id={decodeURIComponent(restaurant[1])} />;
  else if (path === '/me/manage') page = <Manage />;
  else if (path === '/me') page = <Account user={user} onSignedOut={onSignedOut} />;
  else if (path === '/shares') page = <Shares />;
  else page = <Empty title="页面不存在"><Link to="/" className="btn btn-primary">回到首页</Link></Empty>;

  const onRestaurant = path.startsWith('/restaurants');
  const fromRecord = onRestaurant && new URLSearchParams(location.search).get('from') === 'record';
  const focused = path === '/record/new' || !!editMeal;
  const active = (to: string) => to === '/record'
    ? path.startsWith('/record') || fromRecord
    : to === '/'
      ? path === '/' || (onRestaurant && !fromRecord)
      : path.startsWith(to) || (to === '/me' && path.startsWith('/shares'));

  return (
    <div className={`app${focused ? ' focused' : ''}`}>
      <header className="site-head"><BrandLogo /></header>
      <main className="main">{page}</main>
      {!focused && <nav className="tabbar" aria-label="主导航">
        {TABS.map(({ to, label, Icon }) => (
          <Link key={to} to={to} className={`tab${active(to) ? ' is-on' : ''}`} current={active(to)}>
            <Icon size={22} aria-hidden /><span>{label}</span>
          </Link>
        ))}
      </nav>}
    </div>
  );
}
