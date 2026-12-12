import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, X } from 'lucide-react';
import { useState } from 'react';
import type { LibraryEntryDTO } from '@nexus/shared';
import { MediaCard } from '@/components/MediaCard';
import { ButtonLink } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Pagination } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { api } from '@/services/api';

export default function WatchlistPage() {
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['watchlist', page], queryFn: () => api.page<LibraryEntryDTO>('/library/watchlist', { page, pageSize: 30 }) });
  const remove = useMutation({
    mutationFn: (mediaId: string) => api.del(`/library/watchlist/${mediaId}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['watchlist'] }); toast.success('Removed from watchlist'); },
  });
  return (
    <div className="px-4 md:px-8 py-8 space-y-6">
      <header>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Watchlist</h1>
        <p className="mt-1 text-muted">Titles you’ve saved for later.</p>
      </header>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
        <EmptyState icon={<Bookmark className="size-9" />} title="Your watchlist is empty" description="Use the + button on any title to save it here." action={<ButtonLink to="/discover">Discover something</ButtonLink>} />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
            {q.data!.data.map((e) => (
              <div key={e.id} className="relative">
                <MediaCard media={e.media} />
                <button aria-label={`Remove ${e.media.title} from watchlist`} onClick={() => remove.mutate(e.media.id)} className="absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-black/70 text-fg/80 hover:text-fg hover:bg-black"><X className="size-4" /></button>
              </div>
            ))}
          </div>
          <Pagination page={page} totalPages={q.data!.meta.totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
