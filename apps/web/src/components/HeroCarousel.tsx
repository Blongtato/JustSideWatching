import { Info, Play, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MediaSummary } from '@nexus/shared';
import { useMediaActions } from '@/hooks/useMediaActions';
import { cn } from '@/lib/cn';
import { typeLabel } from '@/lib/format';
import { Button, ButtonLink } from './ui/Button';
import { Badge, Skeleton } from './ui/Feedback';
import { RatingBadge } from './ui/Misc';
import { mediaUrl } from '@/services/api';

function Slide({ media, active }: { media: MediaSummary; active: boolean }) {
  const navigate = useNavigate();
  const actions = useMediaActions(media.id);
  return (
    <div className={cn('absolute inset-0 transition-opacity duration-700 ease-out-soft', active ? 'opacity-100' : 'opacity-0 pointer-events-none')} aria-hidden={!active}>
      {media.backdropUrl && <img src={mediaUrl(media.backdropUrl)} alt="" className="absolute inset-0 h-full w-full object-cover" />}
      <div className="absolute inset-0 hero-fade" />
      <div className="relative h-full flex flex-col justify-end px-4 md:px-8 pb-14 md:pb-20 max-w-2xl">
        <div className="flex items-center gap-2 mb-3 text-sm text-fg/80">
          <Badge tone="accent">{typeLabel(media.type)}</Badge>
          {media.isDemo && <Badge tone="demo">Demo</Badge>}
          {media.releaseYear && <span>{media.releaseYear}</span>}
          <RatingBadge value={media.communityRating} />
        </div>
        <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight text-balance">{media.title}</h1>
        <p className="mt-3 text-sm md:text-base text-fg/80 line-clamp-3 max-w-xl">{media.synopsis}</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {media.isPlayable && (
            <Button size="lg" variant="light" icon={<Play className="size-5 fill-current" />} onClick={() => navigate(`/watch/${media.id}`)} tabIndex={active ? 0 : -1}>Watch now</Button>
          )}
          <Button size="lg" variant="secondary" icon={<Plus className="size-5" />} onClick={() => actions.toggleWatchlist(true)} tabIndex={active ? 0 : -1}>Watchlist</Button>
          <ButtonLink to={`/media/${media.id}`} size="lg" variant="ghost" icon={<Info className="size-5" />} tabIndex={active ? 0 : -1}>Details</ButtonLink>
        </div>
      </div>
    </div>
  );
}

export function HeroCarousel({ items, loading }: { items?: MediaSummary[]; loading?: boolean }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = items?.length ?? 0;
  useEffect(() => {
    if (!n || paused) return;
    const t = setInterval(() => setI((x) => (x + 1) % n), 9000);
    return () => clearInterval(t);
  }, [n, paused]);
  if (loading) return <Skeleton className="h-[62vh] min-h-[420px] rounded-none" />;
  if (!n) return null;
  return (
    <section
      className="theme-dark relative h-[62vh] min-h-[420px] max-h-[720px] overflow-hidden"
      aria-roledescription="carousel"
      aria-label="Featured titles"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {items!.map((m, idx) => <Slide key={m.id} media={m} active={idx === i} />)}
      <div className="absolute bottom-16 right-4 md:right-8 flex gap-2" role="tablist" aria-label="Choose featured title">
        {items!.map((m, idx) => (
          <button key={m.id} role="tab" aria-selected={idx === i} aria-label={m.title} onClick={() => setI(idx)} className={cn('h-1.5 rounded-full transition-all duration-300', idx === i ? 'w-8 bg-fg' : 'w-3 bg-fg/35 hover:bg-fg/60')} />
        ))}
      </div>
    </section>
  );
}
