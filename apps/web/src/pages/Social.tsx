import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { useState } from 'react';
import type { ActivityDTO, PaginationMeta, ReviewDTO, UserSummary } from '@nexus/shared';
import { ActivityItem, ReviewCard, UserCard } from '@/components/Social';
import { Button, ButtonLink } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Tabs } from '@/components/ui/Misc';
import { useAuth } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { api } from '@/services/api';

type U = UserSummary & { bio: string; followerCount: number; isFollowing: boolean };

export function Feed({ scope }: { scope: 'following' | 'global' }) {
  const q = useInfiniteQuery({
    queryKey: ['activity', scope],
    queryFn: ({ pageParam }) => api.page<ActivityDTO>('/activity', { scope, page: pageParam, pageSize: 20 }),
    initialPageParam: 1,
    getNextPageParam: (l: { meta: PaginationMeta }) => (l.meta.hasMore ? l.meta.page + 1 : undefined),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data!.pages.flatMap((p) => p.data);
  if (!items.length) return <EmptyState icon={<Users className="size-9" />} title={scope === 'following' ? 'Your feed is quiet' : 'No public activity yet'} description={scope === 'following' ? 'Follow people to see what they start, finish, rate and review.' : undefined} />;
  return (
    <div className="space-y-3">
      {items.map((a) => <ActivityItem key={a.id} a={a} />)}
      {q.hasNextPage && <div className="flex justify-center pt-2"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button></div>}
    </div>
  );
}

export default function SocialPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<'following' | 'global' | 'reviews'>(user ? 'following' : 'global');
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const people = useQuery({ queryKey: ['users', 'social', debounced], queryFn: () => api.page<U>('/users', { q: debounced, pageSize: 8 }) });
  const reviews = useQuery({ queryKey: ['reviews', 'recent'], queryFn: () => api.page<ReviewDTO>('/reviews', { pageSize: 15, sort: 'recent' }), enabled: tab === 'reviews' });
  return (
    <div className="px-4 md:px-8 py-8 grid gap-8 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-5">
        <header>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Social</h1>
          <p className="mt-1 text-muted">See what your friends are watching and what the community thinks.</p>
        </header>
        <Tabs
          tabs={[...(user ? [{ value: 'following' as const, label: 'Following' }] : []), { value: 'global' as const, label: 'Community' }, { value: 'reviews' as const, label: 'Latest reviews' }]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'reviews' ? (reviews.isLoading ? <Spinner /> : <div className="space-y-3">{reviews.data?.data.map((r) => <ReviewCard key={r.id} review={r} showMedia />)}</div>) : <Feed scope={tab} />}
      </div>
      <aside className="space-y-4">
        <section className="rounded-xl border border-line bg-surface/60 p-4">
          <h2 className="font-semibold mb-3">Find people</h2>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or username" aria-label="Search people" className="w-full mb-3" />
          {people.isLoading ? <Spinner className="py-4" /> : (
            <div className="space-y-2">
              {people.data?.data.filter((u) => u.id !== user?.id).map((u) => <UserCard key={u.id} user={u} />)}
              {people.data?.data.length === 0 && <p className="text-sm text-muted">No one matches “{debounced}”.</p>}
            </div>
          )}
        </section>
        {!user && <ButtonLink to="/register" className="w-full">Join Just Side Watching to follow people</ButtonLink>}
      </aside>
    </div>
  );
}
