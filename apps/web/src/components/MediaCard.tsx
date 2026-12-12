import { Info, Play, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import type { MediaSummary } from '@nexus/shared';
import { useMediaActions } from '@/hooks/useMediaActions';
import { cn } from '@/lib/cn';
import { typeLabel } from '@/lib/format';
import { Skeleton } from './ui/Feedback';
import { RatingBadge } from './ui/Misc';
import { mediaUrl } from '@/services/api';

export function Poster({ media, className }: { media: Pick<MediaSummary, 'posterUrl' | 'title'>; className?: string }) {
  return media.posterUrl ? (
    <img src={mediaUrl(media.posterUrl)} alt={media.title} loading="lazy" decoding="async" className={cn('w-full h-full object-cover', className)} />
  ) : (
    <div className={cn('w-full h-full grid place-items-center bg-elevated p-3 text-center text-sm font-semibold text-muted', className)}>{media.title}</div>
  );
}

/** Poster card with hover preview and quick actions (play, watchlist, details). Fully keyboard accessible. */
export function MediaCard({ media, className, progress }: { media: MediaSummary; className?: string; progress?: number }) {
  const navigate = useNavigate();
  const actions = useMediaActions(media.id);
  return (
    <div className={cn('group relative shrink-0', className)}>
      <Link
        to={`/media/${media.id}`}
        className="block aspect-[2/3] overflow-hidden rounded-[var(--radius-card)] bg-surface ring-1 ring-fg/5 transition-all duration-300 ease-out-soft group-hover:ring-accent/60 group-hover:-translate-y-1 group-focus-within:ring-accent/60"
        aria-label={`${media.title}${media.releaseYear ? ` (${media.releaseYear})` : ''}`}
      >
        <Poster media={media} className="transition-transform duration-500 ease-out-soft group-hover:scale-[1.04]" />
        {progress !== undefined && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/60"><div className="h-full bg-accent" style={{ width: `${Math.min(100, progress * 100)}%` }} /></div>
        )}
        {media.status === 'UPCOMING' && <span className="absolute top-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">Coming soon</span>}
      </Link>
      {/* Hover preview */}
      <div className="theme-dark pointer-events-none absolute inset-x-0 bottom-0 top-1/3 rounded-b-[var(--radius-card)] bg-gradient-to-t from-black/95 via-black/70 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 flex flex-col justify-end p-3">
        <div className="pointer-events-auto flex items-center gap-1.5 mb-2">
          {media.isPlayable && (
            <button aria-label={`Play ${media.title}`} onClick={() => navigate(`/watch/${media.id}`)} className="grid size-8 place-items-center rounded-full bg-fg text-bg hover:bg-white">
              <Play className="size-4 fill-current" />
            </button>
          )}
          <button aria-label={`Add ${media.title} to watchlist`} onClick={() => actions.toggleWatchlist(true)} className="grid size-8 place-items-center rounded-full border border-fg/40 bg-black/40 hover:border-white">
            <Plus className="size-4" />
          </button>
          <Link to={`/media/${media.id}`} aria-label={`More about ${media.title}`} className="grid size-8 place-items-center rounded-full border border-fg/40 bg-black/40 hover:border-white">
            <Info className="size-4" />
          </Link>
        </div>
        <p className="text-xs text-fg/80 line-clamp-3">{media.synopsis}</p>
      </div>
      <div className="mt-2 px-0.5">
        <p className="text-sm font-medium truncate" title={media.title}>{media.title}</p>
        <div className="flex items-center gap-2 text-xs text-muted">
          {media.releaseYear && <span>{media.releaseYear}</span>}
          <span className="truncate">{typeLabel(media.type)}</span>
          {media.communityRating > 0 && <RatingBadge value={media.communityRating} className="text-xs ml-auto" />}
        </div>
      </div>
    </div>
  );
}

export function MediaCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('shrink-0', className)}>
      <Skeleton className="aspect-[2/3] rounded-[var(--radius-card)]" />
      <Skeleton className="mt-2 h-4 w-3/4" />
      <Skeleton className="mt-1.5 h-3 w-1/2" />
    </div>
  );
}

export function MediaGrid({ items, loading, skeletons = 12 }: { items?: MediaSummary[]; loading?: boolean; skeletons?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-x-4 gap-y-6">
      {items?.map((m) => <MediaCard key={m.id} media={m} />)}
      {loading && Array.from({ length: skeletons }, (_, i) => <MediaCardSkeleton key={`s${i}`} />)}
    </div>
  );
}
