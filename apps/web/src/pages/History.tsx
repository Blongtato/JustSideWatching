import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, History, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { HistoryItem } from '@nexus/shared';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/Feedback';
import { Pagination } from '@/components/ui/Misc';
import { formatDuration } from '@/lib/format';
import { api, mediaUrl } from '@/services/api';

export default function HistoryPage() {
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['history', page], queryFn: () => api.page<HistoryItem>('/history', { page, pageSize: 40 }) });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/history/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['history'] }) });
  const clear = useMutation({ mutationFn: () => api.del('/history'), onSuccess: () => qc.invalidateQueries({ queryKey: ['history'] }) });
  const groups = new Map<string, HistoryItem[]>();
  for (const h of q.data?.data ?? []) {
    const day = new Date(h.watchedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    groups.set(day, [...(groups.get(day) ?? []), h]);
  }
  return (
    <div className="px-4 md:px-8 py-8 space-y-6 max-w-4xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Viewing history</h1>
          <p className="mt-1 text-muted">Everything you’ve played, most recent first.</p>
        </div>
        {!!q.data?.data.length && <Button variant="secondary" size="sm" icon={<Trash2 className="size-4" />} onClick={() => confirm('Clear your entire viewing history?') && clear.mutate()}>Clear history</Button>}
      </header>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : groups.size === 0 ? <EmptyState icon={<History className="size-9" />} title="No history yet" description="Titles you watch will show up here." /> : (
        [...groups.entries()].map(([day, items]) => (
          <section key={day}>
            <h2 className="mb-2 text-sm font-semibold text-muted">{day}</h2>
            <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
              {items.map((h) => (
                <li key={h.id} className="flex items-center gap-4 p-3">
                  <Link to={`/media/${h.media.id}`} className="shrink-0"><img src={mediaUrl(h.media.posterUrl ?? '')} alt="" className="h-16 w-11 rounded object-cover bg-elevated" loading="lazy" /></Link>
                  <div className="min-w-0 flex-1">
                    <Link to={`/media/${h.media.id}`} className="block truncate font-medium hover:text-accent">{h.media.title}</Link>
                    {h.episode && <p className="truncate text-xs text-muted">S{h.episode.seasonNumber} E{h.episode.number} · {h.episode.title}</p>}
                    <p className="text-xs text-muted flex items-center gap-2">
                      {new Date(h.watchedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · watched {formatDuration(h.secondsWatched)}
                      {h.completed && <span className="flex items-center gap-1 text-success"><CheckCircle2 className="size-3" />Completed</span>}
                      {h.isRewatch && <span className="flex items-center gap-1"><RotateCcw className="size-3" />Rewatch</span>}
                    </p>
                  </div>
                  <button aria-label="Remove from history" onClick={() => del.mutate(h.id)} className="rounded-full p-2 text-muted hover:text-danger hover:bg-fg/5"><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {q.data && <Pagination page={page} totalPages={q.data.meta.totalPages} onChange={setPage} />}
    </div>
  );
}
