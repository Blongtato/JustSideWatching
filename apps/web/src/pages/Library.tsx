import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart, Library, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LIBRARY_STATUS_LABELS, MEDIA_TYPE_LABELS, MEDIA_TYPES, type LibraryEntryDTO, type LibraryStatus, type ListDTO, type UserStats } from '@nexus/shared';
import { ListCard } from '@/components/Lists';
import { MediaCard } from '@/components/MediaCard';
import { StatsPanel } from '@/components/Stats';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { Field, Pagination, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/services/api';

type Tab = 'ALL' | LibraryStatus | 'FAVORITES' | 'LISTS' | 'STATS';

export function LibraryGrid({ items }: { items: LibraryEntryDTO[] }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
      {items.map((e) => (
        <div key={e.id}>
          <MediaCard media={e.media} />
          <div className="mt-1 flex flex-wrap items-center gap-1.5 px-0.5 text-[11px] text-muted">
            {e.status && <span className="rounded bg-white/5 px-1.5 py-0.5">{LIBRARY_STATUS_LABELS[e.status]}</span>}
            {e.isFavorite && <Heart className="size-3 fill-danger text-danger" aria-label="Favorite" />}
            {e.rating && <span>★ {e.rating}</span>}
            {e.episodesWatched > 0 && <span>{e.episodesWatched} eps</span>}
            {e.rewatchCount > 0 && <span>↻ {e.rewatchCount}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function CreateListButton() {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', visibility: 'PUBLIC' as 'PUBLIC' | 'PRIVATE' });
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.post<ListDTO>('/lists', form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['lists'] }); setOpen(false); setForm({ title: '', description: '', visibility: 'PUBLIC' }); toast.success('List created'); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New list</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Create a list">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Field label="Title"><input className="w-full" required maxLength={100} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Description"><textarea className="w-full" rows={3} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label="Visibility">
            <select className="w-full" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value as 'PUBLIC' })}>
              <option value="PUBLIC">Public — visible on your profile</option>
              <option value="PRIVATE">Private — only you</option>
            </select>
          </Field>
          <div className="flex justify-end"><Button type="submit" loading={m.isPending}>Create list</Button></div>
        </form>
      </Modal>
    </>
  );
}

export default function LibraryPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('ALL');
  const [type, setType] = useState('');
  const [sort, setSort] = useState('updated');
  const [page, setPage] = useState(1);
  const isEntries = !['LISTS', 'STATS'].includes(tab);
  const q = useQuery({
    queryKey: ['library', tab, type, sort, page],
    queryFn: () => api.page<LibraryEntryDTO>('/library', { status: ['ALL', 'FAVORITES'].includes(tab) ? undefined : tab, favorites: tab === 'FAVORITES' || undefined, type: type || undefined, sort, page, pageSize: 30 }),
    enabled: isEntries,
  });
  const lists = useQuery({ queryKey: ['lists', 'mine'], queryFn: () => api.get<ListDTO[]>('/lists/mine'), enabled: tab === 'LISTS' });
  const stats = useQuery({ queryKey: ['stats'], queryFn: () => api.get<UserStats>('/library/stats'), enabled: tab === 'STATS' });
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'ALL', label: 'All' },
    ...(['WATCHING', 'PLAN_TO_WATCH', 'COMPLETED', 'ON_HOLD', 'DROPPED'] as LibraryStatus[]).map((s) => ({ value: s as Tab, label: LIBRARY_STATUS_LABELS[s] })),
    { value: 'FAVORITES', label: 'Favorites' },
    { value: 'LISTS', label: 'My Lists' },
    { value: 'STATS', label: 'Statistics' },
  ];
  return (
    <div className="px-4 md:px-8 py-8 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">My Library</h1>
          <p className="mt-1 text-muted">Everything you’re watching, planning and have finished. <Link to={`/profile/${user?.username}`} className="text-accent hover:underline">View public profile</Link></p>
        </div>
        <div className="flex gap-2"><Link to="/watchlist" className="text-sm text-muted hover:text-fg self-center">Watchlist</Link><span className="text-muted self-center">·</span><Link to="/history" className="text-sm text-muted hover:text-fg self-center">History</Link></div>
      </header>
      <Tabs tabs={tabs} value={tab} onChange={(t) => { setTab(t); setPage(1); }} />
      {isEntries && (
        <>
          <div className="flex flex-wrap gap-3">
            <select aria-label="Filter by type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
              <option value="">All types</option>
              {MEDIA_TYPES.map((t) => <option key={t} value={t}>{MEDIA_TYPE_LABELS[t]}</option>)}
            </select>
            <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="updated">Recently updated</option>
              <option value="added">Recently added</option>
              <option value="title">Title</option>
              <option value="rating">Community rating</option>
              <option value="release">Release date</option>
            </select>
          </div>
          {q.isLoading ? <Spinner /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
            <EmptyState icon={<Library className="size-9" />} title="Nothing here yet" description="Add titles from their details page, or start watching to fill your library automatically." />
          ) : (
            <>
              <LibraryGrid items={q.data!.data} />
              <Pagination page={page} totalPages={q.data!.meta.totalPages} onChange={setPage} />
            </>
          )}
        </>
      )}
      {tab === 'LISTS' && (
        <div className="space-y-4">
          <div className="flex justify-end"><CreateListButton /></div>
          {lists.isLoading ? <Spinner /> : lists.data?.length === 0 ? <EmptyState title="No lists yet" description="Create themed collections to share on your profile." /> : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{lists.data?.map((l) => <ListCard key={l.id} list={l} />)}</div>
          )}
        </div>
      )}
      {tab === 'STATS' && (stats.isLoading ? <Spinner /> : stats.data && <StatsPanel stats={stats.data} />)}
    </div>
  );
}
