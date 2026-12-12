import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Plug, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { AddonCatalogDTO, AddonMetaPreviewDTO } from '@nexus/shared';
import { ProviderGrid } from '@/components/ProviderResults';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { useAuth } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/cn';
import { api } from '@/services/api';

const TYPE_LABEL: Record<string, string> = { movie: 'Movies', series: 'Series', anime: 'Anime' };
const catKey = (c: Pick<AddonCatalogDTO, 'providerId' | 'type' | 'id'>) => `${c.providerId}|${c.type}|${c.id}`;

/**
 * Browse the catalogs published by the enabled add-on providers. Results come from the providers
 * (cached server-side); titles are added to the local catalog only when opened.
 */
export default function ExplorePage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const catalogs = useQuery({ queryKey: ['provider-catalogs'], queryFn: () => api.get<AddonCatalogDTO[]>('/providers/catalogs') });
  const browsable = useMemo(() => (catalogs.data ?? []).filter((c) => !c.requiresExtra), [catalogs.data]);
  const selected = browsable.find((c) => catKey(c) === params.get('c')) ?? browsable[0];
  // Catalogs that require an option (e.g. a year) default to their first one.
  const genre = params.get('genre') ?? (selected?.genreRequired ? selected.genres[0] ?? '' : '');
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounce(text.trim(), 350);
  const set = (patch: Record<string, string | null>) => setParams((p) => { for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); } return p; }, { replace: true });

  const list = useInfiniteQuery({
    queryKey: ['provider-catalog', selected && catKey(selected), genre, selected?.searchable ? q : ''],
    enabled: !!selected,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.get<{ items: AddonMetaPreviewDTO[]; hasMore: boolean }>(`/providers/catalogs/${selected!.providerId}?${new URLSearchParams({
      type: selected!.type, catalogId: selected!.id, skip: String(pageParam), ...(genre ? { genre } : {}), ...(q && selected!.searchable ? { search: q } : {}),
    })}`),
    getNextPageParam: (last, pages) => (last.hasMore && last.items.length ? pages.reduce((n, p) => n + p.items.length, 0) : undefined),
  });
  const items = list.data?.pages.flatMap((p) => p.items);

  if (catalogs.isLoading) return <Spinner />;
  if (catalogs.error) return <div className="p-8"><ErrorState error={catalogs.error} onRetry={() => catalogs.refetch()} /></div>;

  return (
    <div className="space-y-6 px-4 py-8 md:px-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Explore providers</h1>
        <p className="mt-1 max-w-2xl text-muted">Catalogs from the add-on providers your administrator approved. Titles appear here whether or not a stream is available; opening one adds it to the catalog and checks every provider for an authorized source.</p>
      </header>
      {!browsable.length ? (
        <EmptyState icon={<Plug className="size-9" />} title="No provider catalogs" description={user?.role === 'ADMIN' ? 'Install or enable a provider with a catalog under Admin → Providers.' : 'Your administrator has not enabled any provider catalogs yet.'} />
      ) : (
        <>
          <nav aria-label="Catalogs" className="flex flex-wrap gap-2">
            {browsable.map((c) => (
              <button key={catKey(c)} type="button" onClick={() => { set({ c: catKey(c), genre: null }); }} aria-pressed={selected && catKey(c) === catKey(selected)}
                className={cn('rounded-full border px-3 py-1.5 text-sm', selected && catKey(c) === catKey(selected) ? 'border-accent bg-accent text-white' : 'border-line bg-surface hover:border-accent/60')}>
                {c.name} <span className="opacity-70">· {TYPE_LABEL[c.type] ?? c.type}</span>
                {new Set(browsable.map((b) => b.providerId)).size > 1 && <span className="opacity-60"> · {c.providerName}</span>}
              </button>
            ))}
          </nav>
          {selected && (
            <div className="flex flex-wrap items-center gap-3">
              {selected.searchable && (
                <label className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                  <span className="sr-only">Search this catalog</span>
                  <input value={text} onChange={(e) => { setText(e.target.value); set({ q: e.target.value || null }); }} placeholder={`Search ${selected.name}…`} className="h-10 w-72 pl-9" />
                </label>
              )}
              {selected.genres.length > 0 && (
                <label className="flex items-center gap-2 text-sm">{selected.genres.every((g) => /^\d{4}$/.test(g)) ? 'Year' : 'Genre'}
                  <select value={genre} onChange={(e) => set({ genre: e.target.value || null })}>
                    {!selected.genreRequired && <option value="">All</option>}
                    {selected.genres.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
          {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.isLoading && !items?.length ? (
            <EmptyState title="Nothing here" description={q ? 'No titles in this catalog match your search.' : 'This catalog returned no titles.'} />
          ) : (
            <ProviderGrid items={items} loading={list.isLoading || list.isFetchingNextPage} />
          )}
          {list.hasNextPage && <div className="text-center"><Button variant="secondary" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>Load more</Button></div>}
        </>
      )}
    </div>
  );
}
