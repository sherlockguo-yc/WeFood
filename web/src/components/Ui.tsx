import { cloneElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { Ban, Camera, ChevronLeft, CircleHelp, Frown, Heart, ImageOff, Meh, QrCode, Repeat2, Smile, Store, X } from 'lucide-react';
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

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }> }) {
  const id = useId();
  const controlId = children.props.id ?? id;
  return <div className="field"><label className="field-label" htmlFor={controlId}>{label}</label>
    {cloneElement(children, { id: controlId, 'aria-describedby': hint ? `${id}-hint` : children.props['aria-describedby'] })}
    {hint && <span id={`${id}-hint`} className="field-hint">{hint}</span>}</div>;
}

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field" role="group" aria-label={label}><span className="field-label">{label}</span>{children}</div>;
}

export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'error' | 'ok' | 'warn'; children: ReactNode; action?: ReactNode }) {
  return <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}><div>{children}</div>{action}</div>;
}

export function PageHead({ title, sub, back, onBack, action }: { title: string; sub?: ReactNode; back?: string; onBack?: () => void; action?: ReactNode }) {
  return (
    <header className="page-head">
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

/** 照片放大查看。 */
export function Lightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="lightbox" role="dialog" aria-modal="true" aria-label={`${alt} 大图`} onClick={onClose}>
    <img src={src} alt={alt} />
    <button type="button" className="lightbox-close" aria-label="关闭大图" onClick={onClose}><X size={20} aria-hidden /></button>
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
      {value && <img className="qr-form-preview" src={photoMedium(value)} alt="点餐二维码" />}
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
      {value && <Button type="button" variant="ghost" onClick={() => onChange(null)}>移除</Button>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}

export function TagInput({ value, onChange, groups, label, exclude = [] }: { value: string[]; onChange: (v: string[]) => void; groups: TagGroup[]; label: string; exclude?: string[] }) {
  const [text, setText] = useState('');
  const known = new Set(groups.flatMap(g => g.names));
  const excluded = new Set(exclude);
  const extra = value.filter(v => !known.has(v) && !excluded.has(v));
  const toggle = (t: string) => onChange(value.includes(t) ? value.filter(x => x !== t) : [...value, t]);
  const add = () => { const t = text.trim(); if (t && !value.includes(t)) onChange([...value, t]); setText(''); };
  return (
    <div className="tag-input" role="group" aria-label={label}>
      {groups.map(g => g.names.length ? (
        <div key={g.category} className="tag-group"><span className="tag-cat">{g.category}</span><div className="chips scroll-chips">{g.names.map(n => <Chip key={n} on={value.includes(n)} onClick={() => toggle(n)}>{n}</Chip>)}</div></div>
      ) : null)}
      {extra.length > 0 && <div className="tag-group"><span className="tag-cat">新增</span><div className="chips scroll-chips">{extra.map(n => <Chip key={n} on onClick={() => toggle(n)}>{n}</Chip>)}</div></div>}
      <div className="inline-add">
        <input aria-label={`${label}：自定义`} placeholder="自定义标签，如：下雨想吃" value={text} maxLength={40}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <Button variant="soft" onClick={add} disabled={!text.trim()}>加标签</Button>
      </div>
    </div>
  );
}

const BJ = 'Asia/Shanghai';
export const fmtTime = (v: string | number) => new Intl.DateTimeFormat('zh-CN', { timeZone: BJ, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(v));
