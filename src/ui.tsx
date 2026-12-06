import { createContext, useContext, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { ShiftStatus, State } from './lib/types.ts';
import { t } from './lib/i18n.ts';

export interface AppCtxValue {
  state: State;
  applyState: (state: State) => void;
  reload: () => Promise<void>;
  toast: (message: string) => void;
  signOut: () => void;
}

export const AppCtx = createContext<AppCtxValue | null>(null);

export function useApp(): AppCtxValue {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('AppCtx is missing');
  return ctx;
}

export function go(path: string): void {
  window.location.hash = path.startsWith('#') ? path : `#${path}`;
}

export function useRoute(): string {
  const [route, setRoute] = useState(() => window.location.hash.replace(/^#/, '') || '/');
  useEffect(() => {
    const onChange = () => {
      setRoute(window.location.hash.replace(/^#/, '') || '/');
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 192 192" width={size} height={size} aria-hidden="true">
      <path d="M32 96h128a64 64 0 0 1-64 56 64 64 0 0 1-64-56z" fill="#FBF5EC" />
      <path d="M44 96h104" stroke="#E1633A" strokeWidth="10" strokeLinecap="round" />
      <path d="M68 76c0-16 12-24 12-36M96 78c0-18 14-26 14-40M124 76c0-14 10-22 10-34" stroke="#F0B37E" strokeWidth="8" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function Header({ title, sub, back }: { title: string; sub?: string; back?: string }) {
  return (
    <div style={{ marginBottom: 16 }}>
      {back && (
        <button className="btn btn-quiet" style={{ paddingLeft: 0, marginBottom: 6 }} onClick={() => (back === 'back' ? window.history.back() : go(back))}>
          ← {t('common.back')}
        </button>
      )}
      <h1 className="h1">{title}</h1>
      {sub && <p className="sub" style={{ marginTop: 6 }}>{sub}</p>}
    </div>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'accent' | 'ghost' | 'soft' | 'quiet' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
};

export function Btn({ variant = 'primary', size = 'md', block, className = '', children, ...rest }: BtnProps) {
  const classes = ['btn', `btn-${variant}`, size === 'lg' ? 'btn-lg' : size === 'sm' ? 'btn-sm' : '', block ? 'btn-block' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <button className={classes} {...rest}>
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  group,
  children,
}: {
  label?: string;
  hint?: string;
  error?: string | null;
  /** A group of controls (chips, stepper) — never wrap those in a <label>. */
  group?: boolean;
  children: ReactNode;
}) {
  const body = (
    <>
      {label && <span className="label">{label}</span>}
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="error-text">{error}</span>}
    </>
  );
  if (group) {
    return (
      <div className="field" role="group" aria-label={label}>
        {body}
      </div>
    );
  }
  return <label className="field">{body}</label>;
}

export function Chip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'good' | 'warn' | 'dark' }) {
  const cls = tone === 'good' ? 'chip chip-good' : tone === 'warn' ? 'chip chip-warn' : tone === 'dark' ? 'chip chip-dark' : 'chip';
  return <span className={cls}>{children}</span>;
}

export function StatusPill({ status }: { status: ShiftStatus }) {
  const map: Record<ShiftStatus, string> = {
    draft: 'status.draft',
    offered: 'status.offered',
    filled: 'status.filled',
    confirmed: 'status.confirmed',
    expired: 'status.expired',
    closed: 'status.closed',
  };
  const tone =
    status === 'confirmed'
      ? 'pill pill-solid'
      : status === 'filled'
        ? 'pill pill-good'
        : status === 'offered'
          ? 'pill pill-open'
          : 'pill';
  return <span className={tone}>{t(map[status] ?? 'status.draft')}</span>;
}

export function Stepper({ value, onChange, min = 1, max = 20, suffix }: { value: number; onChange: (n: number) => void; min?: number; max?: number; suffix?: string }) {
  return (
    <div className="row" style={{ gap: 8 }}>
      <button type="button" className="btn btn-ghost btn-sm" style={{ width: 44, height: 44 }} onClick={() => onChange(Math.max(min, value - 1))} aria-label="minus">
        −
      </button>
      <div className="grow" style={{ textAlign: 'center', fontWeight: 750, fontSize: 17 }}>
        {value}
        {suffix ? <span className="tiny"> {suffix}</span> : null}
      </div>
      <button type="button" className="btn btn-ghost btn-sm" style={{ width: 44, height: 44 }} onClick={() => onChange(Math.min(max, value + 1))} aria-label="plus">
        +
      </button>
    </div>
  );
}

export function Toggle({ checked, onChange, label, note }: { checked: boolean; onChange: (v: boolean) => void; label: string; note?: string }) {
  return (
    <button
      type="button"
      className="list-row static"
      style={{ justifyContent: 'space-between', cursor: 'pointer' }}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <span className="grow">
        <span className="name" style={{ display: 'block' }}>{label}</span>
        {note && <span className="meta" style={{ display: 'block', marginTop: 2 }}>{note}</span>}
      </span>
      <span
        style={{
          width: 50,
          height: 30,
          borderRadius: 999,
          background: checked ? 'var(--green)' : '#ddd3c2',
          position: 'relative',
          flex: 'none',
          transition: 'background .15s ease',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            left: checked ? 23 : 3,
            width: 24,
            height: 24,
            borderRadius: '50%',
            background: '#fff',
            transition: 'left .15s ease',
            boxShadow: '0 1px 3px rgba(0,0,0,.2)',
          }}
        />
      </span>
    </button>
  );
}

export function CopyRow({ value, label }: { value: string; label: string }) {
  const { toast } = useApp();
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast(t('common.copied'));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast(t('common.error'));
    }
  };
  return (
    <div className="stack-sm">
      <span className="label">{label}</span>
      <div className="link-row">
        <span className="link-box">{value}</span>
        <Btn size="sm" variant="soft" onClick={() => void copy()}>
          {copied ? '✓' : t('common.copy')}
        </Btn>
      </div>
    </div>
  );
}

export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return <div className="toast">{message}</div>;
}
