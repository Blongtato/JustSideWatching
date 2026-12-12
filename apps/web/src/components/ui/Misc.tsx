import { Star } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { UserSummary } from '@nexus/shared';
import { cn } from '@/lib/cn';
import { mediaUrl } from '@/services/api';

export function Avatar({ user, size = 40, className }: { user: Pick<UserSummary, 'displayName' | 'avatarUrl' | 'username'>; size?: number; className?: string }) {
  return user.avatarUrl ? (
    <img src={mediaUrl(user.avatarUrl)} alt="" width={size} height={size} loading="lazy" className={cn('rounded-full object-cover bg-elevated shrink-0', className)} style={{ width: size, height: size }} />
  ) : (
    <div className={cn('rounded-full bg-accent/30 grid place-items-center font-semibold shrink-0', className)} style={{ width: size, height: size, fontSize: size * 0.4 }}>{user.displayName.slice(0, 1).toUpperCase()}</div>
  );
}

export function UserLink({ user, className }: { user: UserSummary; className?: string }) {
  return <Link to={`/profile/${user.username}`} className={cn('font-semibold hover:text-accent transition-colors', className)}>{user.displayName}</Link>;
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: Array<{ value: T; label: ReactNode; count?: number }>; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn('flex gap-1 overflow-x-auto scrollbar-none border-b border-line', className)}>
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cn('relative px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors', value === t.value ? 'text-fg' : 'text-muted hover:text-fg')}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 text-xs text-muted">{t.count}</span>}
          {value === t.value && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />}
        </button>
      ))}
    </div>
  );
}

export function RatingInput({ value, onChange, disabled }: { value: number | null; onChange: (v: number | null) => void; disabled?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Your rating out of 10" onMouseLeave={() => setHover(null)}>
      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} out of 10`}
          disabled={disabled}
          onMouseEnter={() => setHover(n)}
          onClick={() => onChange(value === n ? null : n)}
          className="p-0.5"
        >
          <Star className={cn('size-4 transition-colors', n <= shown ? 'fill-accent text-accent' : 'text-fg/20')} />
        </button>
      ))}
      <span className="ml-2 text-sm tabular-nums text-muted w-10">{value ? `${value}/10` : '—'}</span>
    </div>
  );
}

export function RatingBadge({ value, className }: { value: number; className?: string }) {
  if (!value) return null;
  return (
    <span className={cn('inline-flex items-center gap-1 text-sm font-semibold', className)}>
      <Star className="size-3.5 fill-warning text-warning" aria-hidden />
      <span className="tabular-nums">{value.toFixed(1)}</span>
      <span className="sr-only">out of 10</span>
    </span>
  );
}

export function Field({ label, error, children, hint }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-fg/90">{label}</span>
        {children}
      </label>
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

export function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <nav className="flex items-center justify-center gap-2 pt-6" aria-label="Pagination">
      <button className="px-3 py-1.5 rounded-lg text-sm bg-surface border border-line disabled:opacity-40" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
      <span className="text-sm text-muted tabular-nums">Page {page} of {totalPages}</span>
      <button className="px-3 py-1.5 rounded-lg text-sm bg-surface border border-line disabled:opacity-40" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Next</button>
    </nav>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <label className="flex items-start justify-between gap-4 cursor-pointer py-2">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-muted mt-0.5">{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-fg/15')}>
        <span className={cn('absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform', checked && 'translate-x-5')} />
      </button>
    </label>
  );
}
