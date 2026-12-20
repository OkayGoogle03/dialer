import { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, useId, useState, createContext, useEffect } from 'react';
import { SelectField } from './select';

export * from './charts';
export * from './select';
export * from './dialog';
/** Reusable, accessible primitives. Styling lives in ./styles.css (design tokens overridable per tenant). */

type Variant = 'primary' | 'secondary' | 'danger';

export function Button({ variant = 'primary', size, busy, children, className, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'small'; busy?: boolean }) {
  const cls = ['btn', variant !== 'primary' && variant, size, className].filter(Boolean).join(' ');
  return (
    <button className={cls} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}

export function Card({ children, title, className }: { children: ReactNode; title?: string; className?: string }) {
  return (
    <section className={['card', className].filter(Boolean).join(' ')}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

const eye = (open: boolean) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
    {!open && <path d="M3 3l18 18" />}
  </svg>
);

/** A password box with an eye button that shows what was typed, and hides it again. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw-wrap">
      <input {...props} type={shown ? 'text' : 'password'} spellCheck={false} autoCapitalize="off" />
      <button type="button" className="pw-eye" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} title={shown ? 'Hide password' : 'Show password'} disabled={props.disabled}>
        {eye(!shown)}
      </button>
    </span>
  );
}

export function TextField({ label, hint, error, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  const box = { id, 'aria-invalid': !!error || undefined, 'aria-describedby': hint || error ? `${id}-d` : undefined };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rest.type === 'password' ? <PasswordInput {...box} {...{ ...rest, type: undefined }} /> : <input {...box} {...rest} />}
      {(error || hint) && <span id={`${id}-d`} className={error ? 'hint' : 'hint'} style={error ? { color: 'var(--danger)' } : undefined}>{error ?? hint}</span>}
    </div>
  );
}

export function Badge({ children, tone }: { children: ReactNode; tone?: 'ok' | 'off' }) {
  return <span className={['badge', tone].filter(Boolean).join(' ')}>{children}</span>;
}

export function Alert({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'success' }) {
  return <div className={tone} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
}

export const PAGE_SIZES = [25, 50, 100, 150, 200, 250];

/** The words under a table. The app replaces them with translated ones when it starts. */
export const pagerText = { size: 'Rows per page', previous: 'Previous', next: 'Next', page: 'Page {page} of {pages}', count: '{from}–{to} of {total} records' };

export interface Paging { page: number; pageSize: number; total: number; onPage: (page: number) => void; onPageSize: (size: number) => void }

/** The ids of the rows on screen, so that "select all" in a header ticks only what can be seen. */
export const VisibleRows = createContext<Set<string> | null>(null);

/** Record count, rows per page and Previous / Next. Pages are counted from 1. */
export function Pager({ page, pageSize, total, onPage, onPageSize }: Paging) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  // rows can disappear (deleted, filtered) and leave the page past the end
  useEffect(() => { if (total > 0 && page > pages) onPage(pages); }, [total, page, pages, onPage]);
  if (total === 0) return null;
  const say = (text: string, vars: Record<string, number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => String(vars[k] ?? m));
  return (
    <div className="pager no-print">
      <span className="hint">{say(pagerText.count, { from: Math.min((page - 1) * pageSize + 1, total), to: Math.min(page * pageSize, total), total })}</span>
      <div className="pager-controls">
        <SelectField label={pagerText.size} value={String(pageSize)} onChange={(e) => { onPageSize(Number(e.target.value)); onPage(1); }} options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))} />
        <Button type="button" size="small" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>{pagerText.previous}</Button>
        <span className="hint">{say(pagerText.page, { page: Math.min(page, pages), pages })}</span>
        <Button type="button" size="small" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>{pagerText.next}</Button>
      </div>
    </div>
  );
}

/** Pages rows that are already loaded. */
export function usePaged<T>(rows: T[] | null) {
  const [page, onPage] = useState(1);
  const [pageSize, onPageSize] = useState(PAGE_SIZES[0]);
  const total = rows?.length ?? 0;
  const at = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  return { rows: rows && rows.slice((at - 1) * pageSize, at * pageSize), paging: { page: at, pageSize, total, onPage, onPageSize } satisfies Paging };
}

/**
 * Table with built-in loading / error / empty states and paging. Rows are paged here unless `paging` is given (the server
 * sends one page at a time) or is false (a short preview). Past 25 records the table scrolls inside itself.
 */
export function DataTable<T>({ rows, columns, rowKey, loading, error, empty = 'Nothing here yet.', paging }: {
  rows: T[] | null;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  empty?: ReactNode;
  paging?: Paging | false;
}) {
  const own = usePaged(paging === undefined ? rows : null);
  const shown = paging === undefined ? own.rows : rows;
  const bar = paging === undefined ? own.paging : paging;
  if (error) return <Alert>{error}</Alert>;
  if (loading || shown === null) return <EmptyState><Spinner /> Loading…</EmptyState>;
  if (shown.length === 0 && !(bar && bar.total > 0)) return <EmptyState>{empty}</EmptyState>;
  return (
    <VisibleRows.Provider value={new Set(shown.map(rowKey))}>
      <div className={bar && bar.total > PAGE_SIZES[0] ? 'table-wrap tall' : 'table-wrap'}>
        <table>
          <thead><tr>{columns.map((c) => <th key={c.key} scope="col">{c.header}</th>)}</tr></thead>
          <tbody>
            {shown.map((r) => <tr key={rowKey(r)}>{columns.map((c) => <td key={c.key}>{c.render(r)}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {bar && <Pager {...bar} />}
    </VisibleRows.Provider>
  );
}

/** Metric tile: large value, small label, optional trend and gradient highlight. */
export function StatsCard({ title, value, description, trend, tone, highlight }: { title: string; value: ReactNode; description?: string; trend?: { text: string; direction: 'up' | 'down' }; tone?: 'ok' | 'off'; highlight?: boolean }) {
  return (
    <div className={['stat', tone, highlight && 'hot'].filter(Boolean).join(' ')}>
      <div className="hint">{title}</div>
      <div className="stat-value">{value}</div>
      {trend && <div className={`trend ${trend.direction}`}>{trend.direction === 'up' ? '↑' : '↓'} {trend.text}</div>}
      {description && <div className="hint">{description}</div>}
    </div>
  );
}

/** Dependency-free SVG donut with a legend. Segments with a zero value are skipped. */
export function DonutChart({ segments, centerLabel, size = 120 }: { segments: { label: string; value: number; color: string }[]; centerLabel?: string; size?: number }) {
  const total = segments.reduce((n, s) => n + s.value, 0);
  const r = size / 2 - 12;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="donut" role="img" aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(', ')}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity=".1" strokeWidth="14" />
        {total > 0 && segments.filter((s) => s.value > 0).map((s) => {
          const len = (s.value / total) * c;
          const el = <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth="14" strokeLinecap="round" strokeDasharray={`${Math.max(len - 4, 1)} ${c}`} strokeDashoffset={-offset} transform={`rotate(-90 ${size / 2} ${size / 2})`} />;
          offset += len;
          return el;
        })}
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize={size / 5} fontWeight="700" fill="currentColor">{total}</text>
        {centerLabel && <text x="50%" y={size / 2 + size / 7} textAnchor="middle" fontSize="10" fill="currentColor" fillOpacity=".6">{centerLabel}</text>}
      </svg>
      <div className="legend">{segments.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label}: {s.value}</span>)}</div>
    </div>
  );
}
