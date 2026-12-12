import { useInfiniteQuery } from '@tanstack/react-query';
import { SearchX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { MediaSummary, PaginationMeta } from '@nexus/shared';
import { api } from '@/services/api';
import { MediaGrid } from './MediaCard';
import { Button } from './ui/Button';
import { EmptyState, ErrorState } from './ui/Feedback';

/** Infinite, paginated catalog grid driven by API filters. Loads more on scroll (with a button fallback). */
export function CatalogResults({ query, endpoint = '/media' }: { query: Record<string, unknown>; endpoint?: string }) {
  const q = useInfiniteQuery({
    queryKey: ['catalog', endpoint, query],
    queryFn: ({ pageParam }) => api.page<MediaSummary>(endpoint, { ...(query as Record<string, string>), page: pageParam, pageSize: 24 }),
    initialPageParam: 1,
    getNextPageParam: (last: { meta: PaginationMeta }) => (last.meta.hasMore ? last.meta.page + 1 : undefined),
  });
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting && q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage(); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [q]);
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.data) ?? [];
  const total = q.data?.pages[0]?.meta.total;
  if (!q.isLoading && !items.length) return <EmptyState icon={<SearchX className="size-9" />} title="No titles match" description="Try removing a filter or searching for something else." />;
  return (
    <div>
      {total !== undefined && <p className="mb-4 text-sm text-muted" aria-live="polite">{total.toLocaleString()} {total === 1 ? 'title' : 'titles'}</p>}
      <MediaGrid items={items} loading={q.isLoading || q.isFetchingNextPage} skeletons={q.isLoading ? 12 : 6} />
      <div ref={sentinel} />
      {q.hasNextPage && !q.isFetchingNextPage && <div className="mt-8 flex justify-center"><Button variant="secondary" onClick={() => q.fetchNextPage()}>Load more</Button></div>}
    </div>
  );
}
