import { useEffect, useState } from 'react';

const EVENT = 'wefood:navigate';
type NavigationGuard = (to: string) => boolean;
let guard: NavigationGuard | null = null;
let currentPath = location.pathname + location.search;
let flash: string | null = null;

/** 一次性提示：跳转前写入，目标页面挂载时取走，用于保存后回到详情/列表时展示结果。 */
export const setFlash = (message: string) => { flash = message; };
export const takeFlash = () => { const message = flash; flash = null; return message; };

/** 编辑表单用它拦截内链、底部导航和浏览器返回；返回 false 表示取消这次跳转。 */
export function setNavigationGuard(next: NavigationGuard | null) {
  const previous = guard;
  guard = next;
  return () => { if (guard === next) guard = previous; };
}

export function navigate(to: string, replace = false) {
  if (guard && !guard(to)) return;
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  currentPath = to;
  window.dispatchEvent(new Event(EVENT));
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => {
  const next = location.pathname + location.search;
  if (guard && !guard(next)) {
    history.pushState(null, '', currentPath);
    return;
  }
  currentPath = next;
});

export function useLocation() {
  const [loc, setLoc] = useState(() => location.pathname + location.search);
  useEffect(() => {
    const sync = () => setLoc(location.pathname + location.search);
    window.addEventListener('popstate', sync);
    window.addEventListener(EVENT, sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener(EVENT, sync); };
  }, []);
  return loc;
}
