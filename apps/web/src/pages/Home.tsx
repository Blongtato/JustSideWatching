import { useQuery } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ContinueWatchingItem, HomeFeed } from '@nexus/shared';
import { HeroCarousel } from '@/components/HeroCarousel';
import { MediaRow, Row } from '@/components/MediaRow';
import { ErrorState } from '@/components/ui/Feedback';
import { useAuth } from '@/hooks/useAuth';
import { formatDuration } from '@/lib/format';
import { api, mediaUrl } from '@/services/api';

function ContinueCard({ item }: { item: ContinueWatchingItem }) {
  const href = item.episode ? `/watch/${item.media.id}/${item.episode.id}` : `/watch/${item.media.id}`;
  const pct = item.durationSeconds ? item.positionSeconds / item.durationSeconds : 0;
  return (
    <Link to={href} className="group w-[260px] md:w-[300px] shrink-0 snap-start" aria-label={`Resume ${item.media.title}`}>
      <div className="theme-dark relative aspect-video overflow-hidden rounded-[var(--radius-card)] bg-surface ring-1 ring-fg/5 group-hover:ring-accent/60 transition">
        {item.media.backdropUrl && <img src={mediaUrl(item.media.backdropUrl)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
        <div className="absolute inset-0 grid place-items-center opacity-0 group-hover:opacity-100 transition-opacity"><span className="grid size-12 place-items-center rounded-full bg-fg text-bg"><Play className="size-5 fill-current" /></span></div>
        <div className="absolute bottom-2 left-3 right-3">
          <p className="text-sm font-semibold truncate">{item.media.title}</p>
          <p className="text-xs text-fg/70 truncate">{item.episode ? `S${item.episode.seasonNumber} · E${item.episode.number} — ${item.episode.title}` : `${formatDuration(item.durationSeconds - item.positionSeconds)} left`}</p>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-1 bg-fg/15"><div className="h-full bg-accent" style={{ width: `${Math.max(3, pct * 100)}%` }} /></div>
      </div>
    </Link>
  );
}

export function HomePage() {
  const { user, status } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['home', user?.id ?? 'anon'], queryFn: () => api.get<HomeFeed>('/media/home'), enabled: status !== 'loading' });
  if (error) return <div className="p-8"><ErrorState error={error} onRetry={() => refetch()} /></div>;
  const loading = isLoading || status === 'loading';
  return (
    <div>
      <HeroCarousel items={data?.hero} loading={loading} />
      <div className="relative -mt-10 space-y-10">
        {data && data.continueWatching.length > 0 && (
          <Row title="Continue Watching">
            {data.continueWatching.map((c) => <ContinueCard key={c.media.id} item={c} />)}
          </Row>
        )}
        {loading
          ? [0, 1, 2].map((i) => <MediaRow key={i} title="Loading" loading />)
          : data!.rows.map((r) => <MediaRow key={r.key} title={r.title} subtitle={r.reason} items={r.items} href={r.key === 'watchlist' ? '/watchlist' : r.key === 'trending-movies' ? '/movies' : r.key === 'trending-tv' ? '/tv' : r.key === 'trending-anime' ? '/anime' : undefined} />)}
        {!user && status === 'anonymous' && (
          <div className="mx-4 md:mx-8 rounded-2xl border border-line bg-surface p-6 md:p-8 flex flex-col md:flex-row md:items-center gap-4 justify-between">
            <div>
              <h2 className="text-lg font-semibold">Make Just Side Watching yours</h2>
              <p className="text-sm text-muted mt-1">Sign in for Continue Watching, recommendations, watchlists and what your friends are watching.</p>
            </div>
            <Link to="/register" className="text-sm font-semibold text-accent hover:underline">Create a free account →</Link>
          </div>
        )}
      </div>
    </div>
  );
}
