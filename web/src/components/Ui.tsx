import { cloneElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { Ban, Camera, ChevronLeft, ChevronRight, CircleHelp, Frown, Heart, ImageOff, Meh, QrCode, Repeat2, Smile, Store, X } from 'lucide-react';
import { api, message, type Feeling, type TagGroup } from '../api.js';
import { navigate } from '../router.js';

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: undefined }));
    fn().then(data => { if (alive) setState({ data, loading: false }); }).catch(e => { if (alive) setState(s => ({ ...s, loading: false, error: message(e) })); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  /** 就地改写已加载的数据，用于保存后乐观更新，避免整页重拉。 */
  const patch = (fn: (data: T) => T) => setState(s => (s.data === undefined ? s : { ...s, data: fn(s.data) }));
  return { ...state, reload: () => setTick(t => t + 1), patch };
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'soft' | 'ghost' | 'danger' };
export function Button({ variant = 'primary', className = '', type = 'button', ...rest }: BtnProps) {
  return <button type={type} className={`btn btn-${variant} ${className}`.trim()} {...rest} />;
}

export function Link({ to, className, children, label, current }: { to: string; className?: string; children: ReactNode; label?: string; current?: boolean }) {
  return (
    <a href={to} className={className} aria-label={label} aria-current={current ? 'page' : undefined}
      onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(to); }}>
      {children}
    </a>
  );
}

export function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return <button type="button" className={`chip${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={label} onClick={onClick}>{children}</button>;
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return <label className="switch-field">
    <span className="switch-copy"><span className="switch-label">{label}</span>{hint && <span className="field-hint">{hint}</span>}</span>
    <span className="toggle-switch">
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
    </span>
  </label>;
}

export function Field({ label, hint, action, children }: { label: string; hint?: string; action?: ReactNode; children: ReactElement<{ id?: string; 'aria-describedby'?: string }> }) {
  const id = useId();
  const controlId = children.props.id ?? id;
  const control = cloneElement(children, { id: controlId, 'aria-describedby': hint ? `${id}-hint` : children.props['aria-describedby'] });
  return <div className="field"><label className="field-label" htmlFor={controlId}>{label}</label>
    {action ? <div className="field-inline">{control}{action}</div> : control}
    {hint && <span id={`${id}-hint`} className="field-hint">{hint}</span>}</div>;
}

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field" role="group" aria-label={label}><span className="field-label">{label}</span>{children}</div>;
}

export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'error' | 'ok' | 'warn'; children: ReactNode; action?: ReactNode }) {
  return <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}><div>{children}</div>{action}</div>;
}

export function PageHead({ title, sub, back, onBack, action, sticky = false }: { title: string; sub?: ReactNode; back?: string; onBack?: () => void; action?: ReactNode; sticky?: boolean }) {
  const head = useRef<HTMLElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!sticky) return;
    const onScroll = () => setStuck((head.current?.getBoundingClientRect().top ?? 1) <= 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [sticky]);
  return (
    <header ref={head} className={`page-head${sticky ? ' is-sticky' : ''}${stuck ? ' is-stuck' : ''}`}>
      {onBack
        ? <button type="button" className="back" aria-label="返回" onClick={onBack}><ChevronLeft size={24} aria-hidden /></button>
        : back && <Link to={back} className="back" label="返回"><ChevronLeft size={24} aria-hidden /></Link>}
      <div className="page-title"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {action}
    </header>
  );
}

export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = '继续编辑', danger = false, onConfirm, onCancel }: { title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string; danger?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { onCancel(); return; }
      if (event.key !== 'Tab') return;
      const items = [...(box.current?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? [])].filter(item => !item.hasAttribute('disabled'));
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return <div className="modal-mask" onMouseDown={event => { if (event.target === event.currentTarget) onCancel(); }}>
    <div className="modal" ref={box} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}>
      <h2 className="modal-title" id={`${id}-title`}>{title}</h2>
      <div className="modal-body" id={`${id}-body`}>{children}</div>
      <div className="row form-actions modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} autoFocus>{cancelLabel}</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </div>
  </div>;
}

/** 单行文本输入弹窗，用于自定义标签等小任务。 */
export function TextPromptDialog({ title, label, placeholder, maxLength = 40, confirmLabel = '确认', cancelLabel = '取消', onConfirm, onCancel }: { title: string; label: string; placeholder?: string; maxLength?: number; confirmLabel?: string; cancelLabel?: string; onConfirm: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { onCancel(); return; }
      if (event.key !== 'Tab') return;
      const items = [...(box.current?.querySelectorAll<HTMLElement>('button, input, [href], select, textarea, [tabindex]:not([tabindex="-1"])') ?? [])].filter(item => !item.hasAttribute('disabled'));
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const submit = () => { const text = value.trim(); if (text) onConfirm(text); };
  return <div className="modal-mask" onMouseDown={event => { if (event.target === event.currentTarget) onCancel(); }}>
    <div className="modal" ref={box} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
      <h2 className="modal-title" id={`${id}-title`}>{title}</h2>
      <div className="modal-body">
        <label className="field" htmlFor={`${id}-input`}>
          <span className="field-label">{label}</span>
          <input id={`${id}-input`} autoFocus value={value} maxLength={maxLength} placeholder={placeholder}
            onChange={event => setValue(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); submit(); } }} />
        </label>
      </div>
      <div className="row form-actions modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className="btn btn-primary" disabled={!value.trim()} onClick={submit}>{confirmLabel}</button>
      </div>
    </div>
  </div>;
}

/** 底部抽屉：短任务（评价、动作菜单、新建分享）用它，不改变页面滚动位置，底部按钮始终在拇指区。 */
export function BottomSheet({ open, title, onClose, children, footer, label }: { open: boolean; title?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    box.current?.focus();
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous; };
  }, [open, onClose]);
  if (!open) return null;
  return <div className="sheet-mask" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="sheet" ref={box} role="dialog" aria-modal="true" aria-label={label ?? title ?? '面板'} tabIndex={-1}>
      <div className="sheet-head">
        <span className="sheet-grip" aria-hidden="true" />
        {title && <h2 className="sheet-title">{title}</h2>}
        <button type="button" className="sheet-close" aria-label="关闭" onClick={onClose}><X size={18} aria-hidden /></button>
      </div>
      <div className="sheet-body">{children}</div>
      {footer && <div className="sheet-foot">{footer}</div>}
    </div>
  </div>;
}

/** 底部轻提示：保存成功后就近反馈，可带一个「撤销」动作。 */
export function Toast({ message, action, onDismiss, duration = 3200 }: { message: string; action?: { label: string; onClick: () => void }; onDismiss: () => void; duration?: number }) {
  const dismiss = useRef(onDismiss); dismiss.current = onDismiss;
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss.current(), duration);
    return () => window.clearTimeout(timer);
  }, [message, duration]);
  return <div className="toast" role="status" aria-live="polite">
    <span className="toast-text">{message}</span>
    {action && <button type="button" className="toast-action" onClick={() => { action.onClick(); dismiss.current(); }}>{action.label}</button>}
  </div>;
}

/** 照片放大查看，可左右切换。 */
export function Lightbox({ items, start = 0, onClose }: { items: { src: string; alt: string }[]; start?: number; onClose: () => void }) {
  const [index, setIndex] = useState(() => Math.min(Math.max(start, 0), Math.max(0, items.length - 1)));
  const touch = useRef<{ x: number; y: number } | null>(null);
  const step = (delta: number) => setIndex(i => Math.min(items.length - 1, Math.max(0, i + delta)));
  useEffect(() => { setIndex(Math.min(Math.max(start, 0), Math.max(0, items.length - 1))); }, [start, items.length]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, items.length]);
  if (!items.length) return null;
  const current = items[index];
  return <div className="lightbox" role="dialog" aria-modal="true" aria-label={`${current.alt} 大图`} onClick={onClose}>
    <div className="lightbox-top">
      {items.length > 1 ? <span className="lightbox-count" aria-live="polite">{index + 1} / {items.length}</span> : <span />}
      <button type="button" className="lightbox-close" aria-label="关闭大图" onClick={event => { event.stopPropagation(); onClose(); }}><X size={20} aria-hidden /></button>
    </div>
    <div className="lightbox-stage"
      onTouchStart={event => { const t = event.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; }}
      onTouchEnd={event => {
        const from = touch.current; touch.current = null;
        if (!from) return;
        const t = event.changedTouches[0];
        const dx = t.clientX - from.x, dy = t.clientY - from.y;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
      }}>
      <img src={current.src} alt={current.alt} />
    </div>
    {items.length > 1 && <div className="lightbox-nav">
      <button type="button" aria-label="上一张照片" disabled={index === 0} onClick={event => { event.stopPropagation(); step(-1); }}><ChevronLeft size={20} aria-hidden /></button>
      <button type="button" aria-label="下一张照片" disabled={index === items.length - 1} onClick={event => { event.stopPropagation(); step(1); }}><ChevronRight size={20} aria-hidden /></button>
    </div>}
  </div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><p className="empty-title">{title}</p>{children}</div>;
}

export function LoadState({ error, onRetry }: { error?: string; onRetry: () => void }) {
  if (error) return <Notice tone="error" action={<Button variant="soft" onClick={onRetry}>重试</Button>}>{error}</Notice>;
  return <p className="muted loading">正在加载…</p>;
}

export const FEELING_ICONS: Record<Feeling, typeof Heart> = {
  like: Heart,
  good: Smile,
  neutral: Meh,
  dislike: Frown
};

const FEELINGS: { v: Feeling; label: string; Icon: typeof Heart }[] = [
  { v: 'like', label: '喜欢', Icon: FEELING_ICONS.like },
  { v: 'good', label: '良好', Icon: FEELING_ICONS.good },
  { v: 'neutral', label: '一般', Icon: FEELING_ICONS.neutral },
  { v: 'dislike', label: '不合口味', Icon: FEELING_ICONS.dislike }
];

export function FeelingPicker({ name, feeling, again, onChange }: { name: string; feeling: Feeling | null; again: boolean | null; onChange: (v: { feeling: Feeling | null; again: boolean | null }) => void }) {
  return (
    <div className="feeling" role="group" aria-label={`${name}的感受`}>
      {FEELINGS.map(({ v, label, Icon }) => (
        <button key={v} type="button" className={`feel feel-${v}${feeling === v ? ' is-on' : ''}`} aria-pressed={feeling === v}
          onClick={() => onChange({ feeling: feeling === v ? null : v, again })}>
          <Icon size={16} aria-hidden />{label}
        </button>
      ))}
      <button type="button" className={`feel feel-again${again === true ? ' is-on' : ''}`} aria-pressed={again === true} onClick={() => onChange({ feeling, again: again === true ? null : true })}>想再吃</button>
      <button type="button" className={`feel feel-never${again === false ? ' is-on' : ''}`} aria-pressed={again === false} onClick={() => onChange({ feeling, again: again === false ? null : false })}>不再点</button>
    </div>
  );
}

export const feelingText = (feeling: Feeling | null, again: boolean | null) =>
  [feeling === 'like' ? '喜欢' : feeling === 'good' ? '良好' : feeling === 'neutral' ? '一般' : feeling === 'dislike' ? '不合口味' : '', again === true ? '想再吃' : again === false ? '不再点' : '']
    .filter(Boolean).join(' · ') || '未评价';

export function FeelingIcon({ feeling, again, size = 16 }: { feeling: Feeling | null; again: boolean | null; size?: number }) {
  const Icon = feeling ? FEELING_ICONS[feeling] : CircleHelp;
  const label = feelingText(feeling, again);
  return <span className={`feeling-icon feeling-icon-${feeling ?? 'none'}`} role="img" aria-label={label} title={label}>
    <Icon size={size} aria-hidden fill={feeling === 'like' ? 'currentColor' : 'none'} />
    {again === true && <Repeat2 size={Math.max(10, size - 4)} aria-hidden />}
    {again === false && <Ban size={Math.max(10, size - 4)} aria-hidden />}
  </span>;
}

export const isPositive = (o: { feeling: Feeling | null; again: boolean | null }) => o.feeling === 'like' || o.feeling === 'good' || o.again === true;
export const isNegative = (o: { feeling: Feeling | null; again: boolean | null }) => o.feeling === 'dislike' || o.again === false;

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand('copy');
      el.remove();
      return ok;
    } catch { return false; }
  }
}

export const photoSrc = (id: string) => `/api/photos/${encodeURIComponent(id)}`;export const photoThumb = (id: string) => `${photoSrc(id)}?size=thumb`;
export const photoMedium = (id: string) => `${photoSrc(id)}?size=medium`;
export const withPhotoSize = (src: string, size: 'thumb' | 'medium') => `${src}${src.includes('?') ? '&' : '?'}size=${size}`;

/** 店铺照片统一放在顶部轮播里，点击可进入大图继续左右切换。 */
export function ShopGallery({ ids, name, onOpen }: { ids: string[]; name: string; onOpen: (index: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const touchStart = useRef<number | null>(null);
  const dragged = useRef(false);
  const [active, setActive] = useState(0);
  useEffect(() => { setActive(a => Math.min(a, Math.max(0, ids.length - 1))); }, [ids.length]);
  if (!ids.length) return null;
  const current = Math.min(active, ids.length - 1);
  const go = (index: number) => {
    const el = track.current;
    const next = Math.min(ids.length - 1, Math.max(0, index));
    if (el) el.scrollLeft = (el.clientWidth || 1) * next;
    setActive(next);
  };
  return <div className="shop-gallery" role="group" aria-roledescription="carousel" aria-label={`${name} 的照片`}>
    <div className="shop-gallery-track" ref={track}
      onScroll={event => { const el = event.currentTarget; setActive(Math.max(0, Math.min(ids.length - 1, Math.round(el.scrollLeft / (el.clientWidth || 1))))); }}>
      {ids.map((id, index) => <button type="button" key={id} className="shop-gallery-slide"
        aria-label={`查看第 ${index + 1} 张照片：${name}`}
        onTouchStart={event => { touchStart.current = event.touches[0].clientX; dragged.current = false; }}
        onTouchMove={event => { if (touchStart.current !== null && Math.abs(event.touches[0].clientX - touchStart.current) > 8) dragged.current = true; }}
        onClick={() => { if (dragged.current) { dragged.current = false; return; } onOpen(index); }}>
        <GalleryImage id={id} alt={`${name} 照片 ${index + 1}`} eager={index === 0} />
      </button>)}
    </div>
    {ids.length > 1 && <div className="shop-gallery-bar">
      <button type="button" className="gallery-nav" aria-label="上一张照片" disabled={current === 0} onClick={() => go(current - 1)}><ChevronLeft size={18} aria-hidden /></button>
      <div className="shop-gallery-dots">
        {ids.map((id, index) => <button type="button" key={id} className={`gallery-dot${index === current ? ' is-on' : ''}`} aria-label={`第 ${index + 1} 张照片`} aria-current={index === current ? 'true' : undefined} onClick={() => go(index)} />)}
      </div>
      <span className="shop-gallery-count" aria-live="polite">{current + 1} / {ids.length}</span>
      <button type="button" className="gallery-nav" aria-label="下一张照片" disabled={current === ids.length - 1} onClick={() => go(current + 1)}><ChevronRight size={18} aria-hidden /></button>
    </div>}
  </div>;
}

function GalleryImage({ id, alt, eager }: { id: string; alt: string; eager: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="shop-cover cover-placeholder" role="img" aria-label={alt}><ImageOff size={24} aria-hidden /></span>;
  return <img className="shop-cover" src={photoMedium(id)} alt={alt} loading={eager ? 'eager' : 'lazy'} draggable={false} onError={() => setFailed(true)} />;
}

/** 菜品照片固定在菜名下方，多张并排，不再混进评价内容。 */
export function DishPhotos({ ids, name, onOpen }: { ids: string[]; name: string; onOpen: (index: number) => void }) {
  if (!ids.length) return null;
  return <div className="dish-photos" role="group" aria-label={`${name} 的照片`}>
    {ids.map((id, index) => <DishPhoto key={id} id={id} alt={`${name} 照片 ${index + 1}`} onOpen={() => onOpen(index)} />)}
  </div>;
}

function DishPhoto({ id, alt, onOpen }: { id: string; alt: string; onOpen: () => void }) {
  const [failed, setFailed] = useState(false);
  return <button type="button" className="dish-photo" aria-label={`查看大图：${alt}`} onClick={onOpen}>
    {failed
      ? <span className="dish-photo-ph" role="img" aria-label="照片无法加载"><ImageOff size={20} aria-hidden /></span>
      : <img src={photoThumb(id)} alt={alt} loading="lazy" draggable={false} onError={() => setFailed(true)} />}
  </button>;
}

export function CoverImage({ src, alt, className, fallback = 'image', onOpen }: { src?: string; alt: string; className: string; fallback?: 'store' | 'image'; onOpen?: (src: string) => void }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    const Icon = fallback === 'store' ? Store : ImageOff;
    return <span className={`${className} cover-placeholder`} role="img" aria-label={alt}><Icon size={24} aria-hidden /></span>;
  }
  const image = <img className={className} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
  return onOpen ? <button type="button" className="cover-open" aria-label={`查看大图：${alt}`} onClick={() => onOpen(src)}>{image}</button> : image;
}

function PhotoItem({ id, src, alt, onRemove, onOpen }: { id: string; src: (id: string) => string; alt: string; onRemove?: () => void; onOpen?: () => void }) {
  const [failed, setFailed] = useState(false);
  const image = failed
    ? <span className="photo-ph" role="img" aria-label="照片无法加载"><ImageOff size={24} aria-hidden /></span>
    : <img src={src(id)} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
  return (
    <figure className="photo">
      {onOpen && !failed ? <button type="button" className="photo-open" aria-label={`查看大图：${alt}`} onClick={onOpen}>{image}</button> : image}
      {onRemove && <button type="button" className="photo-x" aria-label={`移除${alt}`} onClick={onRemove}><X size={16} aria-hidden /></button>}
    </figure>
  );
}

export function PhotoStrip({ ids, src = photoThumb, onRemove, onOpen }: { ids: string[]; src?: (id: string) => string; onRemove?: (id: string) => void; onOpen?: (id: string) => void }) {
  if (!ids.length) return null;
  return (
    <div className="photos">
      {ids.map((id, i) => <PhotoItem key={id} id={id} src={src} alt={`照片 ${i + 1}`} onRemove={onRemove ? () => onRemove(id) : undefined} onOpen={onOpen ? () => onOpen(id) : undefined} />)}
    </div>
  );
}

const PHOTO_MAX_EDGE = 1600;
const PHOTO_QUALITY = 0.85;
const PHOTO_SKIP_BYTES = 512 * 1024;

/**
 * 上传前把照片缩到长边 1600px 并转成 JPEG，缩短在跨境链路上的传输时间，
 * 降低长请求被中断的概率。压缩失败或压不小就原样上传，由服务端判定。
 */
async function shrinkPhoto(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size <= PHOTO_SKIP_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) { bitmap.close(); return file; }
    // 透明 PNG 转 JPEG 会变黑底，先垫一层白底，保证二维码等内容仍然可读
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified });
  } catch { return file; }
}

export function PhotoInput({ onAdd }: { onAdd: (ids: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="photo-input">
      <label className={`btn btn-soft${busy ? ' is-busy' : ''}`}>
        <Camera size={18} aria-hidden />{busy ? '照片上传中…' : '添加照片'}
        <input className="visually-hidden" type="file" accept="image/*" multiple disabled={busy}
          onChange={async e => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (!files.length) return;
            if (files.length > 8) { setError('一次最多上传 8 张，已只上传前 8 张'); }
            else setError('');
            setBusy(true);
            try {
              const form = new FormData();
              for (const f of files.slice(0, 8)) form.append('photos', await shrinkPhoto(f));
              const saved = await api<{ id: string }[]>('/photos', { method: 'POST', body: form });
              onAdd(saved.map(s => s.id));
            } catch (x) { setError(message(x)); } finally { setBusy(false); }
          }} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

export function QrInput({ value, onChange }: { value?: string | null; onChange: (id: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="qr-input">
      {value && <div className="qr-preview-wrap">
        <img className="qr-form-preview" src={photoMedium(value)} alt="点餐二维码" />
        <button type="button" className="photo-x" aria-label="移除点餐二维码" onClick={() => onChange(null)}><X size={16} aria-hidden /></button>
      </div>}
      <label className={`btn btn-soft${busy ? ' is-busy' : ''}`}>
        <QrCode size={18} aria-hidden />{busy ? '上传中…' : value ? '替换二维码' : '上传二维码'}
        <input className="visually-hidden" type="file" accept="image/*" disabled={busy}
          onChange={async e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setBusy(true); setError('');
            try {
              const form = new FormData();
              form.append('photos', await shrinkPhoto(file));
              const saved = await api<{ id: string }[]>('/photos', { method: 'POST', body: form });
              onChange(saved[0]?.id ?? null);
            } catch (x) { setError(message(x)); } finally { setBusy(false); }
          }} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

export function TagInput({ value, onChange, groups, label, exclude = [] }: { value: string[]; onChange: (v: string[]) => void; groups: TagGroup[]; label: string; exclude?: string[] }) {
  const [customOpen, setCustomOpen] = useState(false);
  const known = new Set(groups.flatMap(g => g.names));
  const excluded = new Set(exclude);
  const extra = value.filter(v => !known.has(v) && !excluded.has(v));
  const displayGroups: TagGroup[] = groups.length ? groups : [{ category: label, names: [] }];
  const customGroup = displayGroups.find(g => g.category === '我的标签')
    ?? displayGroups.find(g => g.category === '口味')
    ?? displayGroups[displayGroups.length - 1];
  const toggle = (t: string) => onChange(value.includes(t) ? value.filter(x => x !== t) : [...value, t]);
  const add = (raw: string) => { const t = raw.trim(); if (t && !value.includes(t)) onChange([...value, t]); };
  return (
    <div className="tag-input" role="group" aria-label={label}>
      {displayGroups.map(g => {
        const isCustom = g === customGroup;
        const names = isCustom ? [...new Set([...g.names, ...extra])] : g.names;
        if (!names.length && !isCustom) return null;
        return <div key={g.category} className="tag-group">
          <span className="tag-cat">{g.category}</span>
          <div className="chips scroll-chips">
            {names.map(n => <Chip key={n} on={value.includes(n)} onClick={() => toggle(n)}>{n}</Chip>)}
          </div>
          {isCustom && <button type="button" className="chip chip-add" title="新增标签" onClick={() => setCustomOpen(true)}>新增标签</button>}
        </div>;
      })}
      {customOpen && <TextPromptDialog title="添加自定义标签" label="标签名" placeholder="输入标签名" maxLength={40}
        onConfirm={tag => { add(tag); setCustomOpen(false); }} onCancel={() => setCustomOpen(false)} />}
    </div>
  );
}

const BJ = 'Asia/Shanghai';
export const fmtTime = (v: string | number) => new Intl.DateTimeFormat('zh-CN', { timeZone: BJ, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(v));
