import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MediaSummary, UserSummary } from '@nexus/shared';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/cn';
import { typeLabel } from '@/lib/format';
import { api, mediaUrl } from '@/services/api';
import { Avatar } from './ui/Misc';

type Suggest = { media: MediaSummary[]; users: UserSummary[] };

/** Global search with debounced suggestions (titles + people) and full keyboard navigation. */
export function SearchBox({ className, autoFocus }: { className?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const debounced = useDebounce(q.trim(), 220);
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const { data, isFetching } = useQuery({
    queryKey: ['suggest', debounced],
    queryFn: ({ signal }) => api.get<Suggest>('/search/suggest', { q: debounced }, signal),
    enabled: debounced.length >= 2,
    staleTime: 30_000,
  });
  const options = [
    ...(data?.media ?? []).map((m) => ({ key: m.id, href: `/media/${m.id}`, m })),
    ...(data?.users ?? []).map((u) => ({ key: u.id, href: `/profile/${u.username}`, u })),
  ];
  useEffect(() => setActive(-1), [debounced]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const go = (href: string) => { setOpen(false); setQ(''); navigate(href); };
  const submit = () => { if (q.trim()) go(`/search?q=${encodeURIComponent(q.trim())}`); };

  return (
    <div ref={box} className={cn('relative', className)}>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted" aria-hidden />
        <input
          type="search"
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls="search-suggestions"
          aria-activedescendant={active >= 0 ? `sugg-${active}` : undefined}
          aria-label="Search titles and people"
          placeholder="Search movies, shows, anime, people…"
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (active >= 0 && options[active]) go(options[active].href); else submit(); }
            else if (e.key === 'Escape') setOpen(false);
          }}
          className="w-full h-10 pl-9 pr-9 rounded-full bg-surface/80 border-line"
        />
        {q && <button aria-label="Clear search" onClick={() => setQ('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-fg"><X className="size-4" /></button>}
      </div>
      {open && debounced.length >= 2 && (
        <div id="search-suggestions" role="listbox" className="absolute z-50 mt-2 w-full overflow-hidden rounded-xl border border-line bg-elevated shadow-2xl">
          {options.length === 0 && <p className="px-4 py-3 text-sm text-muted">{isFetching ? 'Searching…' : 'No matches. Press Enter for full search.'}</p>}
          {options.map((o, idx) => (
            <button
              key={o.key}
              id={`sugg-${idx}`}
              role="option"
              aria-selected={idx === active}
              onMouseEnter={() => setActive(idx)}
              onClick={() => go(o.href)}
              className={cn('flex w-full items-center gap-3 px-3 py-2 text-left', idx === active && 'bg-fg/5')}
            >
              {'m' in o && o.m ? (
                <>
                  <img src={mediaUrl(o.m.posterUrl ?? '')} alt="" className="h-12 w-8 rounded object-cover bg-surface" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{o.m.title}</span>
                    <span className="block text-xs text-muted">{typeLabel(o.m.type)}{o.m.releaseYear ? ` · ${o.m.releaseYear}` : ''}</span>
                  </span>
                </>
              ) : 'u' in o && o.u ? (
                <>
                  <Avatar user={o.u} size={32} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{o.u.displayName}</span>
                    <span className="block text-xs text-muted">@{o.u.username}</span>
                  </span>
                </>
              ) : null}
            </button>
          ))}
          <button onClick={submit} className="w-full border-t border-line px-4 py-2.5 text-left text-sm text-accent hover:bg-fg/5">See all results for “{q.trim()}”</button>
        </div>
      )}
    </div>
  );
}
