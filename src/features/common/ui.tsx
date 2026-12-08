import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { Link } from 'react-router';
import { useT } from '../i18n';
import { playSound } from '../sound/sound';
import { errorKey, isRetryable } from './errors';

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-cocoa text-cream hover:bg-ink border-cocoa',
  secondary: 'bg-white text-ink border-cocoa/40 hover:bg-butter/50',
  ghost: 'bg-transparent text-ink border-transparent hover:bg-cocoa/10',
  danger: 'bg-white text-red-800 border-red-800/60 hover:bg-red-50',
};
const btnBase =
  'inline-flex items-center justify-center gap-1.5 rounded-full border-2 px-4 min-h-11 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 select-none';

export function Button({
  variant = 'secondary',
  className,
  sound = true,
  onClick,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; sound?: boolean }) {
  return (
    <button
      type={type}
      className={cx(btnBase, variants[variant], className)}
      onClick={(e) => {
        if (sound) playSound('button');
        onClick?.(e);
      }}
      {...rest}
    />
  );
}

export function LinkButton({
  to,
  variant = 'secondary',
  className,
  children,
}: {
  to: string;
  variant?: Variant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={cx(btnBase, variants[variant], className)}>
      {children}
    </Link>
  );
}

/** Diary page container */
export function Page({ title, actions, children, wide }: { title: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <section className={cx('mx-auto w-full px-3 py-4 sm:px-6', wide ? 'max-w-7xl' : 'max-w-4xl')} aria-labelledby="page-title">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-cocoa/30 pb-3">
        <h1 id="page-title" tabIndex={-1} className="font-display text-2xl text-cocoa sm:text-3xl">
          {title}
        </h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function Card({ children, className, as: As = 'div', id }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'li' | 'article'; id?: string }) {
  return <As id={id} className={cx('rounded-diary border-2 border-cocoa/20 bg-white/80 p-4 shadow-[0_3px_0_rgba(137,117,104,0.25)]', className)}>{children}</As>;
}

export function Loading({ label }: { label?: string }) {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-3 p-8 text-cocoa">
      <span aria-hidden className="inline-block h-5 w-5 animate-spin rounded-full border-4 border-pink border-t-cocoa" />
      <span>{label ?? t('common.loading')}</span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="rounded-diary border-2 border-red-800/40 bg-red-50 p-4 text-red-900">
      <p className="font-semibold">
        <span aria-hidden>! </span>
        {t('error.title')}
      </p>
      <p className="mt-1 text-sm">{t(errorKey(error))}</p>
      {onRetry && isRetryable(error) && (
        <Button className="mt-3" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
      {onRetry && !isRetryable(error) && (
        <Button className="mt-3" variant="ghost" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}

/** Inline error message (forms) */
export function InlineError({ error }: { error: unknown }) {
  const t = useT();
  if (!error) return null;
  return (
    <p role="alert" className="text-sm font-semibold text-red-800">
      <span aria-hidden>! </span>
      {t(errorKey(error))}
    </p>
  );
}

export function EmptyState({ message, cta }: { message: string; cta?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-diary border-2 border-dashed border-cocoa/30 bg-white/60 p-8 text-center">
      <img src={`${import.meta.env.BASE_URL}assets/character-hamster.png`} alt="" className="h-24 w-24 object-contain" />
      <p className="text-cocoa">{message}</p>
      {cta}
    </div>
  );
}

/** Status shown with icon text + color (never color alone). */
export function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'off' | 'info'; children: ReactNode }) {
  const map = {
    ok: 'bg-mint text-ink border-ink/30',
    warn: 'bg-butter text-ink border-ink/30',
    off: 'bg-cocoa/15 text-ink border-ink/30 line-through decoration-1',
    info: 'bg-lavender text-ink border-ink/30',
  } as const;
  const icon = { ok: '●', warn: '▲', off: '✕', info: '◆' }[tone];
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold', map[tone])}>
      <span aria-hidden>{icon}</span>
      <span className={tone === 'off' ? 'no-underline' : undefined}>{children}</span>
    </span>
  );
}

const inputCls =
  'w-full rounded-xl border-2 border-cocoa/30 bg-white px-3 min-h-11 text-ink placeholder:text-cocoa/50 focus:border-cocoa';

export function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-cocoa">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="text-xs font-semibold text-red-800">
          <span aria-hidden>! </span>
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField({
  label,
  hint,
  error,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode; error?: ReactNode }) {
  const auto = useId();
  const id = rest.id ?? auto;
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(' ') || undefined;
  return (
    <Field label={label} hint={hint} error={error} id={id}>
      <input id={id} className={inputCls} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
    </Field>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  hint,
  error,
  disabled,
}: {
  label: ReactNode;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  hint?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [last, setLast] = useState(value);
  if (last !== value) {
    setLast(value);
    setText(String(value));
  }
  return (
    <Field label={label} hint={hint} error={error} id={id}>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        className={inputCls}
        value={text}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(n)) onChange(n);
        }}
      />
    </Field>
  );
}

export function RangeField({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.01,
  format,
}: {
  label: ReactNode;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  step?: number;
  format?: (n: number) => string;
}) {
  const id = useId();
  const shown = format ? format(value) : String(Math.round(value * 100) / 100);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </label>
        <output htmlFor={id} className="text-xs tabular-nums text-cocoa">
          {shown}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={shown}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-8 w-full accent-cocoa"
      />
    </div>
  );
}

export function ColorField({ label, value, onChange }: { label: ReactNode; value: string; onChange: (hex: string) => void }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <span className="flex items-center gap-2">
        <span className="font-mono text-xs uppercase text-cocoa">{value}</span>
        <input
          id={id}
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-10 w-12 cursor-pointer rounded-lg border-2 border-cocoa/30 bg-white p-0.5"
        />
      </span>
    </div>
  );
}

export function SelectField({
  label,
  options,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { label: ReactNode; options: { value: string; label: string; disabled?: boolean }[] }) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      <select id={id} className={inputCls} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  description,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  description?: ReactNode;
}) {
  const t = useT();
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <span id={id} className="text-sm font-semibold text-ink">
          {label}
        </span>
        {description && <p className="text-xs text-cocoa">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative inline-flex min-h-11 min-w-20 items-center justify-center rounded-full border-2 px-3 text-xs font-bold',
          checked ? 'border-cocoa bg-mint text-ink' : 'border-cocoa/40 bg-white text-cocoa',
        )}
      >
        <span aria-hidden className="mr-1">
          {checked ? '●' : '○'}
        </span>
        {checked ? t('common.on') : t('common.off')}
      </button>
    </div>
  );
}

/** Segmented choice (radio group) */
export function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: ReactNode;
  value: V;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-semibold text-ink">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label
            key={o.value}
            className={cx(
              'inline-flex min-h-10 cursor-pointer items-center rounded-full border-2 px-3 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cocoa',
              value === o.value ? 'border-cocoa bg-pink font-bold text-ink' : 'border-cocoa/30 bg-white text-ink',
            )}
          >
            <input type="radio" className="sr-only" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            {value === o.value && <span aria-hidden className="mr-1">✓</span>}
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Two-step destructive confirm without modal focus traps. */
export function ConfirmButton({
  label,
  message,
  onConfirm,
  disabled,
}: {
  label: string;
  message: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button variant="danger" onClick={() => setOpen(true)} disabled={disabled}>
        {label}
      </Button>
    );
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-red-800/40 bg-red-50 p-2">
      <p className="text-sm text-red-900">{message}</p>
      <Button
        variant="danger"
        onClick={() => {
          setOpen(false);
          onConfirm();
        }}
      >
        {t('common.confirm')}
      </Button>
      <Button variant="ghost" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </Button>
    </div>
  );
}

export function SaveIndicator({ status }: { status: 'idle' | 'dirty' | 'saving' | 'saved' | 'error' }) {
  const t = useT();
  const text = {
    idle: t('common.saved'),
    saved: t('common.saved'),
    dirty: t('common.unsaved'),
    saving: t('common.saving'),
    error: t('error.title'),
  }[status];
  const tone = status === 'error' ? 'warn' : status === 'dirty' || status === 'saving' ? 'info' : 'ok';
  return (
    <span role="status" aria-live="polite">
      <Badge tone={tone}>{text}</Badge>
    </span>
  );
}

export function CopyLink({ url }: { url: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {t('manage.link')}
      </label>
      <input id={id} readOnly value={url} className={cx(inputCls, 'min-w-0 flex-1 font-mono text-xs')} onFocus={(e) => e.currentTarget.select()} />
      <Button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard unavailable; the field is selectable */
          }
        }}
      >
        {copied ? t('common.copied') : t('common.copy')}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? t('common.copied') : ''}
      </span>
    </div>
  );
}

/** Absolute share URL for a hash route, respecting the Pages base path. */
export function shareUrl(path: string): string {
  const { origin } = window.location;
  return `${origin}${import.meta.env.BASE_URL}#${path}`;
}
