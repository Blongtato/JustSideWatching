import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { MEDIA_TYPE_LABELS, MEDIA_TYPES, type Genre, type MediaType } from '@nexus/shared';
import { cn } from '@/lib/cn';
import { languageName } from '@/lib/format';
import { api } from '@/services/api';

export const SORTS = [
  { value: 'popularity', label: 'Most popular' },
  { value: 'recent', label: 'Recently released' },
  { value: 'rating', label: 'Highest rated' },
  { value: 'title', label: 'Title A–Z' },
];

/** Reads/writes catalog filters from the URL so filtered views are shareable. */
export function useCatalogParams(fixedTypes?: MediaType[]) {
  const [params, setParams] = useSearchParams();
  const list = (k: string) => params.get(k)?.split(',').filter(Boolean) ?? [];
  const state = {
    q: params.get('q') ?? '',
    type: fixedTypes ?? (list('type') as MediaType[]),
    genre: list('genre'),
    yearFrom: params.get('yearFrom') ?? '',
    yearTo: params.get('yearTo') ?? '',
    minRating: params.get('minRating') ?? '',
    language: params.get('language') ?? '',
    playable: params.get('playable') === 'true',
    sort: params.get('sort') ?? '',
    page: Number(params.get('page') ?? 1),
  };
  const update = (patch: Record<string, string | string[] | boolean | number | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      const s = Array.isArray(v) ? v.join(',') : v === false || v === undefined ? '' : String(v);
      if (s) next.set(k, s); else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const reset = () => setParams(state.q ? { q: state.q } : {}, { replace: true });
  const query = { q: state.q || undefined, type: state.type, genre: state.genre, yearFrom: state.yearFrom || undefined, yearTo: state.yearTo || undefined, minRating: state.minRating || undefined, language: state.language || undefined, playable: state.playable || undefined, sort: state.sort || undefined };
  return { state, update, reset, query };
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', active ? 'border-accent bg-accent/20 text-fg' : 'border-line text-muted hover:text-fg hover:border-white/30')}>
      {children}
    </button>
  );
}

export function FilterPanel({ ctl, showTypes = true }: { ctl: ReturnType<typeof useCatalogParams>; showTypes?: boolean }) {
  const { state, update, reset } = ctl;
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api.get<Genre[]>('/media/genres'), staleTime: Infinity });
  const langs = useQuery({ queryKey: ['languages'], queryFn: () => api.get<Array<{ code: string; count: number }>>('/media/languages'), staleTime: Infinity });
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const thisYear = new Date().getFullYear() + 2;
  return (
    <div className="space-y-5 rounded-xl border border-line bg-surface/60 p-4 md:p-5">
      {showTypes && (
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Type</legend>
          <div className="flex flex-wrap gap-2">
            {MEDIA_TYPES.map((t) => <Chip key={t} active={state.type.includes(t)} onClick={() => update({ type: toggle(state.type, t) })}>{MEDIA_TYPE_LABELS[t]}</Chip>)}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Genres</legend>
        <div className="flex flex-wrap gap-2">
          {genres.data?.map((g) => <Chip key={g.slug} active={state.genre.includes(g.slug)} onClick={() => update({ genre: toggle(state.genre, g.slug) })}>{g.name}</Chip>)}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <label className="text-xs text-muted">From year
          <select className="mt-1 w-full" value={state.yearFrom} onChange={(e) => update({ yearFrom: e.target.value })}>
            <option value="">Any</option>
            {Array.from({ length: 60 }, (_, i) => thisYear - i).map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted">To year
          <select className="mt-1 w-full" value={state.yearTo} onChange={(e) => update({ yearTo: e.target.value })}>
            <option value="">Any</option>
            {Array.from({ length: 60 }, (_, i) => thisYear - i).map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted">Minimum rating
          <select className="mt-1 w-full" value={state.minRating} onChange={(e) => update({ minRating: e.target.value })}>
            <option value="">Any</option>
            {[9, 8, 7, 6, 5].map((r) => <option key={r} value={r}>{r}+</option>)}
          </select>
        </label>
        <label className="text-xs text-muted">Language
          <select className="mt-1 w-full" value={state.language} onChange={(e) => update({ language: e.target.value })}>
            <option value="">Any</option>
            {langs.data?.map((l) => <option key={l.code} value={l.code}>{languageName(l.code)} ({l.count})</option>)}
          </select>
        </label>
        <label className="text-xs text-muted">Sort by
          <select className="mt-1 w-full" value={state.sort} onChange={(e) => update({ sort: e.target.value })}>
            {state.q && <option value="">Best match</option>}
            {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={state.playable} onChange={(e) => update({ playable: e.target.checked })} />
          Only show titles I can play now
        </label>
        <button onClick={reset} className="flex items-center gap-1.5 text-xs text-muted hover:text-fg"><RotateCcw className="size-3.5" />Reset filters</button>
      </div>
    </div>
  );
}
