import { useQuery } from '@tanstack/react-query';
import { UserRound } from 'lucide-react';
import { useState } from 'react';
import type { UserSummary } from '@nexus/shared';
import type { AddonMetaPreviewDTO } from '@nexus/shared';
import { CatalogResults } from '@/components/CatalogResults';
import { ProviderGrid } from '@/components/ProviderResults';
import { FilterPanel, useCatalogParams } from '@/components/Filters';
import { SearchBox } from '@/components/SearchBox';
import { UserCard } from '@/components/Social';
import { EmptyState, Spinner } from '@/components/ui/Feedback';
import { Pagination, Tabs } from '@/components/ui/Misc';
import { api } from '@/services/api';

type UserResult = UserSummary & { bio: string; followerCount: number; isFollowing: boolean };

function PeopleResults({ q }: { q: string }) {
  const [page, setPage] = useState(1);
  const r = useQuery({ queryKey: ['users', q, page], queryFn: () => api.page<UserResult>('/users', { q, page, pageSize: 20 }) });
  if (r.isLoading) return <Spinner />;
  if (!r.data?.data.length) return <EmptyState icon={<UserRound className="size-9" />} title="No people found" description="Private profiles only appear when you search their exact username." />;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{r.data.data.map((u) => <UserCard key={u.id} user={u} />)}</div>
      <Pagination page={page} totalPages={r.data.meta.totalPages} onChange={setPage} />
    </>
  );
}

/** Titles from add-on provider catalogs that are not yet in the local catalog. */
function ProviderSearch({ q }: { q: string }) {
  const r = useQuery({ queryKey: ['provider-search', q], queryFn: () => api.get<AddonMetaPreviewDTO[]>('/providers/search', { q }), enabled: q.length > 0, staleTime: 5 * 60_000 });
  const extra = r.data?.filter((m) => !m.localId) ?? [];
  if (r.isLoading) return <p className="text-sm text-muted">Searching providers…</p>;
  if (!extra.length) return null;
  return (
    <section aria-labelledby="provider-results-h" className="space-y-4">
      <h2 id="provider-results-h" className="text-lg font-semibold">More from providers <span className="text-sm font-normal text-muted">({extra.length})</span></h2>
      <ProviderGrid items={extra} />
    </section>
  );
}

export default function SearchPage() {
  const ctl = useCatalogParams();
  const [tab, setTab] = useState<'titles' | 'people'>('titles');
  const q = ctl.state.q;
  return (
    <div className="px-4 md:px-8 py-8 space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold tracking-tight">{q ? <>Results for “{q}”</> : 'Search'}</h1>
      <div className="sm:hidden"><SearchBox autoFocus={!q} /></div>
      <form className="hidden sm:block max-w-xl" onSubmit={(e) => { e.preventDefault(); ctl.update({ q: new FormData(e.currentTarget).get('q') as string }); }} role="search">
        <input name="q" defaultValue={q} key={q} placeholder="Refine your search…" className="w-full h-11" aria-label="Search query" />
      </form>
      <Tabs tabs={[{ value: 'titles', label: 'Titles' }, { value: 'people', label: 'People' }]} value={tab} onChange={setTab} />
      {tab === 'titles' ? (
        <>
          <FilterPanel ctl={ctl} />
          {q || ctl.state.genre.length || ctl.state.type.length ? <CatalogResults query={ctl.query} /> : <EmptyState title="Start typing to search" description="Search by title, original title or alternative title — typos are fine." />}
          {q && <ProviderSearch q={q} />}
        </>
      ) : q ? <PeopleResults q={q} /> : <EmptyState title="Search for people" description="Enter a name or username above." />}
    </div>
  );
}
