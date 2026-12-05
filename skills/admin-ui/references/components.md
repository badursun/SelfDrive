# Admin UI: reference components

React + TypeScript + Tailwind, using the tokens in `tokens.css`. Adapt names and paths to the project; keep the
anatomy, sizes and token usage. Primitives go in one shared folder (e.g. `components/ui/`), admin composites in another
(e.g. `components/admin/`). Pages only compose these.

## Helpers

```ts
// lib/cn.ts
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

// lib/format.ts: one place for locale, time zone and currency
const LOCALE = 'en-GB'; // the product's locale
const TZ = 'Europe/London'; // the product's time zone
const dt = new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' });
export const fmtDateTime = (d: string | number | Date) => dt.format(new Date(d));
export const fmtNumber = (n: number) => n.toLocaleString(LOCALE);
export const fmtMoney = (minor: number, currency: string) =>
  new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).format(minor / 100);
```

## Button

```tsx
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef } from 'react';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-colors ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background ' +
    'disabled:pointer-events-none disabled:opacity-50 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        outline: 'border border-input bg-background hover:bg-accent hover:text-accent-foreground',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        destructive: 'bg-destructive-fill text-destructive-foreground hover:bg-destructive-fill/90',
        success: 'bg-success text-white hover:bg-success/90',
        warning: 'bg-warning text-black hover:bg-warning/90',
      },
      size: { default: 'h-9 px-4', sm: 'h-8 px-3 text-xs', lg: 'h-11 px-6', icon: 'h-9 w-9' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & { pending?: boolean; pendingText?: string };
export const Button = forwardRef<HTMLButtonElement, Props>(({ className, variant, size, type = 'button', pending, pendingText, children, disabled, ...p }, ref) => (
  <button ref={ref} type={type} disabled={disabled || pending} aria-busy={pending || undefined} className={cn(buttonVariants({ variant, size }), className)} {...p}>
    {pending && pendingText ? pendingText : children}
  </button>
));
```

Use: `<Button pending={saving} pendingText="Saving…">Save</Button>`. `className` only for layout (`ml-auto`, `w-full`).

## Field, Input

```tsx
export const inputClass =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm placeholder:text-muted-foreground ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background ' +
  'disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive';

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { compact?: boolean }>(
  ({ className, compact, ...p }, ref) => <input ref={ref} className={cn(inputClass, compact && 'h-9', className)} {...p} />,
);

/** Label above, help or error below, wired for screen readers. */
export function Field({ id, label, help, error, required, info, children }: {
  id: string; label: string; help?: string; error?: string; required?: boolean; info?: React.ReactNode; children: React.ReactElement;
}) {
  const desc = error ? `${id}-err` : help ? `${id}-help` : undefined;
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center gap-1">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
          {required && <span className="text-destructive"> *</span>}
        </label>
        {info}
      </div>
      {React.cloneElement(children, { id, 'aria-invalid': !!error || undefined, 'aria-describedby': desc })}
      {error ? (
        <p id={`${id}-err`} role="alert" className="mt-1 text-xs text-destructive">{error}</p>
      ) : help ? (
        <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">{help}</p>
      ) : null}
    </div>
  );
}
```

## Badge, StatusPill

```tsx
export type Tone = 'good' | 'attention' | 'progress' | 'problem' | 'neutral';
export const TONE: Record<Tone, string> = {
  good: 'bg-success/10 text-success-strong dark:text-success',
  attention: 'bg-warning/15 text-warning-strong dark:text-warning',
  progress: 'bg-info/10 text-info',
  problem: 'bg-destructive/10 text-destructive',
  neutral: 'bg-muted text-muted-foreground',
};

// lib/status.ts: the only place raw values become words and colours
export const STATUS = {
  review: {
    pending: { label: 'Awaiting approval', tone: 'attention' },
    approved: { label: 'Approved', tone: 'good' },
    rejected: { label: 'Rejected', tone: 'problem' },
    hidden: { label: 'Hidden', tone: 'neutral' },
  },
} as const satisfies Record<string, Record<string, { label: string; tone: Tone }>>;

const humanise = (v: string) => v.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export function StatusPill({ domain, value }: { domain: keyof typeof STATUS; value: string }) {
  const s = (STATUS[domain] as Record<string, { label: string; tone: Tone }>)[value] ?? { label: humanise(value), tone: 'neutral' as Tone };
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', TONE[s.tone])}>{s.label}</span>;
}
```

## Alert

```tsx
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
const ALERT = {
  info: { box: 'border-info/40 bg-info/10', icon: 'text-info', Icon: Info },
  success: { box: 'border-success/40 bg-success/10', icon: 'text-success', Icon: CircleCheck },
  warning: { box: 'border-warning/50 bg-warning/10', icon: 'text-warning', Icon: TriangleAlert },
  destructive: { box: 'border-destructive/40 bg-destructive/10', icon: 'text-destructive', Icon: CircleAlert },
} as const;

/** A persistent condition the user should act on. Not for help text (InfoPopover) or transient results (toast). */
export function Alert({ tone = 'info', title, children, actions }: {
  tone?: keyof typeof ALERT; title: string; children?: React.ReactNode; actions?: React.ReactNode;
}) {
  const a = ALERT[tone];
  return (
    <div role={tone === 'destructive' ? 'alert' : 'status'} className={cn('flex flex-wrap items-start gap-3 rounded-lg border px-4 py-3', a.box)}>
      <a.Icon aria-hidden className={cn('mt-0.5 h-4 w-4 shrink-0', a.icon)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-xs text-muted-foreground">{children}</div>}
      </div>
      {actions && <div className="ml-auto flex shrink-0 gap-2">{actions}</div>}
    </div>
  );
}
```

## InfoPopover

```tsx
import * as Popover from '@radix-ui/react-popover';
export function InfoPopover({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={label} className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <Info className="h-3.5 w-3.5" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content collisionPadding={8} sideOffset={6} className="z-50 max-w-xs rounded-md border bg-popover p-3 text-xs text-popover-foreground shadow-md">
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
// <Field id="tax" label="Tax rate" info={<InfoPopover label="About tax rate">Applied when …</InfoPopover>}>…
```

## Card, PanelCard, StatCard

```tsx
export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('rounded-lg border bg-card text-card-foreground shadow-sm', className)} {...p} />;

export function PanelCard({ title, icon, actions, children }: { title: string; icon?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border bg-card shadow-sm">
      <header className="flex min-h-[3.25rem] items-center gap-2 border-b bg-card-header px-4 text-card-header-foreground">
        {icon && <span aria-hidden className="[&_svg]:h-4 [&_svg]:w-4">{icon}</span>}
        <h2 className="text-sm font-semibold">{title}</h2>
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </header>
      <div className="flex flex-col gap-4 p-4 [&>*+*]:border-t [&>*+*]:pt-4">{children}</div>
    </section>
  );
}

export function StatCard({ label, value, icon, delta }: { label: string; value: string; icon?: React.ReactNode; delta?: { text: string; tone: Tone } }) {
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between text-sm text-muted-foreground">{label}<span aria-hidden>{icon}</span></div>
      <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {delta && <div className={cn('mt-1 inline-flex rounded px-1.5 text-xs', TONE[delta.tone])}>{delta.text}</div>}
    </Card>
  );
}
```

## PageHeader

```tsx
export function PageHeader({ title, subtitle, icon, leading, actions }: {
  title: string; subtitle?: string; icon?: React.ReactNode; leading?: React.ReactNode; actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-[1_1_10rem] items-center gap-3">
        {leading ?? (icon && <span aria-hidden className="text-muted-foreground [&_svg]:h-5 [&_svg]:w-5">{icon}</span>)}
        <div className="min-w-0">
          <h1 className="line-clamp-1 text-lg font-bold leading-tight sm:line-clamp-none" title={title}>{title}</h1>
          {subtitle && <p className="text-sm leading-tight text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2 sm:flex-nowrap">{actions}</div>}
    </header>
  );
}
```

## EmptyState, LoadingState, ErrorState

```tsx
type Empty =
  | { kind: 'data'; noun: string; action?: React.ReactNode }
  | { kind: 'filter'; query?: string; onClear: () => void }
  | { kind: 'not-asked'; prompt: string };

export function EmptyState({ empty, icon }: { empty: Empty; icon: React.ReactNode }) {
  const [title, text, action] =
    empty.kind === 'data' ? [`No ${empty.noun} yet`, `New ${empty.noun} will appear here.`, empty.action]
    : empty.kind === 'filter' ? [empty.query ? `No results for "${empty.query}"` : 'No matches', 'Try other filters.', <Button variant="outline" size="sm" onClick={empty.onClear}>Clear filters</Button>]
    : [empty.prompt, null, null];
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed bg-muted/30 px-6 py-14 text-center">
      <div aria-hidden className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">{icon}</div>
      <p className="text-sm font-semibold">{title}</p>
      {text && <p className="text-xs text-muted-foreground">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export const LoadingState = ({ rows = 3 }: { rows?: number }) => (
  <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-2 p-4">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="h-10 animate-pulse rounded bg-muted" />)}
  </div>
);

export function ErrorState({ error, onRetry }: { error: { status?: number; message: string }; onRetry?: () => void }) {
  if (error.status === 403) return <Alert tone="info" title="You don't have access to this" />;
  return <Alert tone="destructive" title="Couldn't load" actions={onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}>{error.message}</Alert>;
}
```

## DataTable, Pagination

```tsx
import { ChevronDown, ChevronUp, ChevronsUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
export type Column<T> = { key: string; header: string; sortable?: boolean; align?: 'left' | 'right'; render: (row: T) => React.ReactNode };
export type Sort = { field: string; dir: 'asc' | 'desc' } | null;

export function DataTable<T>({ columns, rows, rowKey, sort, onSort, loading, error, onRetry, empty, emptyIcon }: {
  columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string; sort: Sort; onSort: (s: Sort) => void;
  loading: boolean; error: { status?: number; message: string } | null; onRetry: () => void; empty: Empty; emptyIcon: React.ReactNode;
}) {
  if (loading) return <Card><LoadingState /></Card>;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (!rows.length) return <EmptyState empty={empty} icon={emptyIcon} />;
  const next = (f: string): Sort => (sort?.field !== f ? { field: f, dir: 'asc' } : sort.dir === 'asc' ? { field: f, dir: 'desc' } : null);
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="h-10 border-b text-left text-xs font-medium text-muted-foreground">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn('px-4 font-medium', c.align === 'right' && 'text-right')}
                aria-sort={sort?.field === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                {c.sortable ? (
                  <button type="button" onClick={() => onSort(next(c.key))} className="inline-flex items-center gap-1 hover:text-foreground">
                    {c.header}
                    {sort?.field === c.key ? (sort.dir === 'asc' ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />) : <ChevronsUpDown className="h-3.5 w-3.5 opacity-40" />}
                  </button>
                ) : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="border-b last:border-0 hover:bg-muted/50">
              {columns.map((c) => (
                <td key={c.key} className={cn('px-4 py-2 align-middle', c.align === 'right' && 'text-right tabular-nums')}>{c.render(r) ?? <span className="text-muted-foreground">—</span>}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ page, pages, total, pageSize, onPage, onPageSize }: {
  page: number; pages: number; total: number; pageSize: number; onPage: (p: number) => void; onPageSize: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <label htmlFor="page-size">Page size</label>
        <select id="page-size" value={pageSize} onChange={(e) => onPageSize(+e.target.value)} className={cn(inputClass, 'h-8 w-20')}>
          {[10, 25, 50, 100].map((n) => <option key={n}>{n}</option>)}
        </select>
        <span>{fmtNumber(total)} records</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="tabular-nums">Page {page} / {Math.max(1, pages)}</span>
        <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft /></Button>
        <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight /></Button>
      </div>
    </div>
  );
}
```

URL table state (`useTableParams`): read `page`, `pageSize`, `sort=field:asc|desc` and `f_<key>` from the query string;
setters write all changed keys in **one** navigation (no scroll jump) and reset `page` to 1 when a filter or the page
size changes. Fetch with the params in the query key and keep the previous data while the next page loads.

## Dialog, ConfirmDialog, SaveBar

```tsx
import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
const SIZE = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-xl', '2xl': 'max-w-2xl' } as const;

export function Dialog({ open, onOpenChange, title, description, size = 'md', footer, children }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; size?: keyof typeof SIZE; footer?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-overlay/40 backdrop-blur-[1px]" />
        <D.Content className={cn('fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border bg-card shadow-2xl', SIZE[size])}>
          <div className="flex items-start gap-3 border-b px-5 py-3">
            <div className="min-w-0 flex-1">
              <D.Title className="text-[15px] font-semibold tracking-[-0.01em]">{title}</D.Title>
              {description && <D.Description className="text-xs text-muted-foreground">{description}</D.Description>}
            </div>
            <D.Close asChild><Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Close"><X /></Button></D.Close>
          </div>
          {children && <div className="min-h-0 overflow-y-auto px-5 py-4">{children}</div>}
          {footer && <div className="flex justify-end gap-2 border-t bg-muted/20 px-5 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Destructive confirmation: the body says what will happen, with real numbers. */
export function ConfirmDialog({ open, onOpenChange, title, consequence, verb, pendingVerb, pending, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; consequence: React.ReactNode; verb: string; pendingVerb: string; pending: boolean; onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} size="sm"
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
        <Button variant="destructive" pending={pending} pendingText={pendingVerb} onClick={onConfirm}>{verb}</Button>
      </>}>
      <p className="text-sm">{consequence}</p>
    </Dialog>
  );
}

/** Bottom bar of a long form. */
export function SaveBar({ dirty, saving, onCancel, onSave, saveLabel = 'Save' }: { dirty: boolean; saving: boolean; onCancel: () => void; onSave: () => void; saveLabel?: string }) {
  return (
    <div className="sticky bottom-0 z-10 flex items-center gap-2 border-t bg-background px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      <div className="ml-auto flex gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button pending={saving} pendingText="Saving…" onClick={onSave}>{saveLabel}</Button>
      </div>
    </div>
  );
}
```

## Shell: nav config, Sidebar, Topbar

```tsx
// nav.ts: the single source for sidebar, drawer, command palette, page title and route guard
import type { LucideIcon } from 'lucide-react';
export type NavItem = { href: string; label: string; icon: LucideIcon; permission?: string; feature?: string };
export type NavGroup = { label: string | null; items: NavItem[] };
export const NAV: NavGroup[] = [
  { label: null, items: [{ href: '/', label: 'Dashboard', icon: LayoutDashboard }] },
  { label: 'Content', items: [{ href: '/pages', label: 'Pages', icon: FileText, permission: 'page:read' }] },
  { label: 'Admin', items: [{ href: '/users', label: 'Users', icon: Users, permission: 'user:read' }] },
];
export const visibleGroups = (can: (p: string) => boolean, on: (f: string) => boolean) =>
  NAV.map((g) => ({ ...g, items: g.items.filter((i) => (!i.permission || can(i.permission)) && (!i.feature || on(i.feature))) })).filter((g) => g.items.length);
export const activeItem = (path: string) =>
  NAV.flatMap((g) => g.items).filter((i) => (i.href === '/' ? path === '/' : path === i.href || path.startsWith(i.href + '/'))).sort((a, b) => b.href.length - a.href.length)[0];
export const permissionFor = (path: string) => activeItem(path)?.permission; // route guard

// Sidebar.tsx
export function Sidebar({ groups, path, version }: { groups: NavGroup[]; path: string; version: string }) {
  const active = activeItem(path)?.href;
  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r bg-card md:flex">
      <div className="flex h-14 items-center border-b px-5">{/* logo */}</div>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-4 overflow-y-auto p-3">
        {groups.map((g, gi) => (
          <div key={gi} className="flex flex-col gap-0.5">
            {g.label && <div className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">{g.label}</div>}
            {g.items.map((i) => {
              const on = i.href === active;
              return (
                <a key={i.href} href={i.href} aria-current={on ? 'page' : undefined}
                  className={cn('flex items-center gap-3 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                    on ? 'bg-selected text-selected-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
                  <i.icon aria-hidden className="h-4 w-4 shrink-0" />
                  <span className="truncate">{i.label}</span>
                </a>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-t px-5 py-3 font-mono text-[11px] text-muted-foreground">{version}</div>
    </aside>
  );
}

// Layout.tsx
export function AppLayout({ children, ...nav }: { children: React.ReactNode } & React.ComponentProps<typeof Sidebar>) {
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar {...nav} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-6">
          {/* md:hidden menu button (opens the same groups in a Sheet) · page title: activeItem(path)?.label, text-sm font-semibold truncate */}
          <div className="ml-auto flex shrink-0 items-center gap-1">{/* ⌘K search · notifications · theme toggle · user menu */}</div>
        </header>
        {/* global banners (Alert) */}
        <main className="flex-1 overflow-y-auto px-6 pt-6 pb-10">{children}</main>
      </div>
    </div>
  );
}
```

## List page composition

```tsx
export function UsersPage() {
  const t = useTableParams({ defaultPageSize: 25, filterKeys: ['q', 'role'] });
  const q = useQuery({ queryKey: ['users', t.page, t.pageSize, t.filters, t.sort], queryFn: () => api.listUsers(t), placeholderData: keepPreviousData });
  const filtered = Object.values(t.filters).some(Boolean);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<Users />} title="Users" subtitle="People who can sign in"
        actions={<><Button variant="outline" size="sm"><Download /> Download CSV</Button><Button size="sm"><Plus /> New user</Button></>} />
      <div className="flex flex-wrap items-end gap-2 sm:gap-3">
        <div className="w-full sm:w-[220px]">
          <label htmlFor="q" className="mb-1 block text-xs text-muted-foreground">Search</label>
          <Input id="q" compact placeholder="Name or e-mail" defaultValue={t.filters.q} onChange={debounce((e) => t.setFilter('q', e.target.value), 400)} />
        </div>
        {/* role select (styled menu), date range … */}
      </div>
      <DataTable columns={columns} rows={q.data?.rows ?? []} rowKey={(u) => u.id} sort={t.sort} onSort={t.setSort}
        loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} emptyIcon={<Users />}
        empty={filtered ? { kind: 'filter', query: t.filters.q, onClear: t.clearFilters } : { kind: 'data', noun: 'users' }} />
      {!!q.data?.total && <Pagination page={t.page} pages={q.data.pages} total={q.data.total} pageSize={t.pageSize} onPage={t.setPage} onPageSize={t.setPageSize} />}
    </div>
  );
}
```

## Without Tailwind

Keep the tokens and write one stylesheet of component classes that read them, e.g.:

```css
.btn { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 16px; border-radius: calc(var(--radius) - 2px);
  font-size: 14px; font-weight: 500; border: 1px solid transparent; cursor: pointer; transition: background-color .15s, color .15s; }
.btn:focus-visible { outline: none; box-shadow: 0 0 0 2px hsl(var(--background)), 0 0 0 4px hsl(var(--ring)); }
.btn:disabled { opacity: .5; pointer-events: none; }
.btn--primary { background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); }
.btn--outline { background: hsl(var(--background)); border-color: hsl(var(--input)); }
.btn--outline:hover, .btn--ghost:hover { background: hsl(var(--accent)); }
.btn--destructive { background: hsl(var(--destructive-fill)); color: hsl(var(--destructive-foreground)); }
.btn--sm { height: 32px; padding: 0 12px; font-size: 12px; }
.card { background: hsl(var(--card)); border: 1px solid hsl(var(--border)); border-radius: var(--radius); }
.pill { display: inline-flex; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 500; }
.pill--good { background: hsl(var(--success) / .1); color: hsl(var(--success-strong)); }
.pill--attention { background: hsl(var(--warning) / .15); color: hsl(var(--warning-strong)); }
.pill--problem { background: hsl(var(--destructive) / .1); color: hsl(var(--destructive)); }
.pill--neutral { background: hsl(var(--muted)); color: hsl(var(--muted-foreground)); }
```

Same rule as with Tailwind: these classes are the only place values appear; pages use the classes.
