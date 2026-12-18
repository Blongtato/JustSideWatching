import { useQuery } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, CheckCircle2, Clock, Heart, Lock, Play, PlayCircle, RotateCcw, Users, Youtube } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { LIBRARY_STATUS_LABELS, LIBRARY_STATUSES, type EpisodeDTO, type LibraryStatus, type MediaDetail, type MediaSummary, type ReviewDTO, type SeasonDTO, type UserSummary } from '@nexus/shared';
import { AddToListButton } from '@/components/AddToList';
import { Poster } from '@/components/MediaCard';
import { MediaRow } from '@/components/MediaRow';
import { ReviewCard, ReviewForm } from '@/components/Social';
import { SourceList, useSources } from '@/components/Sources';
import { WatchOptions } from '@/components/WatchOptions';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState, ErrorState, Skeleton, Spinner } from '@/components/ui/Feedback';
import { Avatar, Pagination, RatingBadge, RatingInput } from '@/components/ui/Misc';
import { useAuth } from '@/hooks/useAuth';
import { useMediaActions } from '@/hooks/useMediaActions';
import { cn } from '@/lib/cn';
import { formatRuntime, isSeries, languageName, typeLabel } from '@/lib/format';
import { api, mediaUrl } from '@/services/api';

function EpisodeCard({ ep, mediaId }: { ep: EpisodeDTO; mediaId: string }) {
  const pct = ep.progress && ep.progress.durationSeconds ? ep.progress.positionSeconds / ep.progress.durationSeconds : 0;
  const aired = !ep.airDate || new Date(ep.airDate) <= new Date();
  const openable = ep.isPlayable || ep.canCheckProviders;
  const inner = (
    <div className={cn('group flex gap-4 rounded-xl border border-line bg-surface p-3 transition-colors', openable && 'hover:border-accent/50')}>
      <div className="relative w-36 md:w-44 shrink-0 aspect-video overflow-hidden rounded-lg bg-elevated">
        {ep.thumbnailUrl && <img src={mediaUrl(ep.thumbnailUrl)} alt="" loading="lazy" className="h-full w-full object-cover" />}
        {openable && <div className="absolute inset-0 grid place-items-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity"><PlayCircle className="size-9" /></div>}
        {pct > 0 && <div className="absolute inset-x-0 bottom-0 h-1 bg-black/60"><div className="h-full bg-accent" style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>}
      </div>
      <div className="min-w-0 flex-1 py-0.5">
        <div className="flex items-start gap-2">
          <p className="font-semibold text-sm"><span className="text-muted mr-1.5">{ep.isSpecial ? 'SP' : ep.number}.</span>{ep.title}</p>
          {ep.progress?.completed && <CheckCircle2 className="size-4 text-success shrink-0" aria-label="Watched" />}
        </div>
        <p className="mt-1 text-xs text-muted flex flex-wrap gap-x-3">
          {ep.runtimeMinutes && <span>{ep.runtimeMinutes}m</span>}
          {ep.airDate && <span>{aired ? '' : 'Airs '}{new Date(ep.airDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
          <span className={ep.isPlayable ? 'text-success' : ep.canCheckProviders ? 'text-accent' : ''}>{ep.isPlayable ? 'Available' : ep.canCheckProviders ? 'Check providers' : aired ? 'No authorized source' : 'Upcoming'}</span>
        </p>
        <p className="mt-1.5 text-xs text-fg/70 line-clamp-2">{ep.synopsis}</p>
      </div>
    </div>
  );
  return openable ? <Link to={`/watch/${mediaId}/${ep.id}`} aria-label={`Play episode ${ep.number}: ${ep.title}`}>{inner}</Link> : inner;
}

function Seasons({ media }: { media: MediaDetail }) {
  const ordered = [...media.seasons].sort((a, b) => (a.number === 0 ? 1 : b.number === 0 ? -1 : a.number - b.number));
  const [seasonId, setSeasonId] = useState(ordered[0]?.id);
  useEffect(() => setSeasonId(ordered[0]?.id), [media.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ queryKey: ['season', seasonId], queryFn: () => api.get<{ season: SeasonDTO; episodes: EpisodeDTO[] }>(`/seasons/${seasonId}/episodes`), enabled: !!seasonId });
  if (!ordered.length) return <EmptyState title="No episode information yet" />;
  return (
    <section aria-labelledby="episodes-h">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 id="episodes-h" className="text-xl font-semibold">Episodes</h2>
        <select aria-label="Season" value={seasonId} onChange={(e) => setSeasonId(e.target.value)} className="min-w-44">
          {ordered.map((s) => <option key={s.id} value={s.id}>{s.title} ({s.episodeCount})</option>)}
        </select>
      </div>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="grid gap-3 lg:grid-cols-2">{q.data!.episodes.map((ep) => <EpisodeCard key={ep.id} ep={ep} mediaId={media.id} />)}</div>
      )}
    </section>
  );
}

function Reviews({ media }: { media: MediaDetail }) {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<'recent' | 'popular'>('recent');
  const q = useQuery({ queryKey: ['reviews', media.id, page, sort], queryFn: () => api.page<ReviewDTO>(`/media/${media.id}/reviews`, { page, pageSize: 10, sort }) });
  return (
    <section id="reviews" aria-labelledby="reviews-h" className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 id="reviews-h" className="text-xl font-semibold">Reviews {q.data && <span className="text-muted text-base font-normal">({q.data.meta.total})</span>}</h2>
        <select aria-label="Sort reviews" value={sort} onChange={(e) => setSort(e.target.value as 'recent')}><option value="recent">Newest</option><option value="popular">Most liked</option></select>
      </div>
      {user && !media.userState?.hasReviewed && <ReviewForm mediaId={media.id} />}
      {!user && <p className="text-sm text-muted"><Link to="/login" className="text-accent hover:underline">Sign in</Link> to write a review.</p>}
      {q.isLoading ? <Spinner /> : q.data?.data.length === 0 ? <EmptyState title="No reviews yet" description="Be the first to share what you thought." /> : q.data?.data.map((r) => <ReviewCard key={r.id} review={r} />)}
      {q.data && <Pagination page={page} totalPages={q.data.meta.totalPages} onChange={setPage} />}
    </section>
  );
}

export default function MediaDetailsPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['media', id, user?.id], queryFn: () => api.get<MediaDetail>(`/media/${id}`) });
  const similar = useQuery({ queryKey: ['similar', id], queryFn: () => api.get<MediaSummary[]>(`/media/${id}/similar`) });
  const friends = useQuery({ queryKey: ['friends-watched', id, user?.id], queryFn: () => api.get<Array<{ user: UserSummary; status: LibraryStatus; rating: number | null }>>(`/media/${id}/friends`), enabled: !!user });
  const actions = useMediaActions(id);
  const movieSources = useSources(id, null, !!q.data && !isSeries(q.data.type) && (q.data.canCheckProviders || q.data.isPlayable));
  if (q.isLoading) return <div><Skeleton className="h-[50vh] rounded-none" /><div className="p-8 space-y-3"><Skeleton className="h-8 w-1/3" /><Skeleton className="h-4 w-2/3" /></div></div>;
  if (q.error || !q.data) return <div className="p-8"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const m = q.data;
  const st = m.userState;
  const series = isSeries(m.type);
  const resumeHref = st?.progress?.episodeId ? `/watch/${m.id}/${st.progress.episodeId}` : `/watch/${m.id}`;
  const hasProgress = !!st?.progress && !st.progress.completed && st.progress.positionSeconds > 5;
  const checking = !series && movieSources.isLoading && (m.canCheckProviders || m.isPlayable);
  const playable = series ? m.isPlayable || m.canCheckProviders : (movieSources.data?.sources.length ?? 0) > 0 || (m.isPlayable && movieSources.isError);

  return (
    <div>
      <section className="theme-dark relative min-h-[520px] md:min-h-[600px]">
        {m.backdropUrl && <img src={mediaUrl(m.backdropUrl)} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        <div className="absolute inset-0 hero-fade" />
        <div className="relative px-4 md:px-8 pt-24 pb-10 flex flex-col md:flex-row gap-8 items-start md:items-end">
          <div className="w-40 md:w-56 shrink-0 aspect-[2/3] overflow-hidden rounded-xl shadow-2xl ring-1 ring-fg/10"><Poster media={m} /></div>
          <div className="min-w-0 flex-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-sm text-fg/80">
              <Badge tone="accent">{typeLabel(m.type)}</Badge>
              {m.isDemo && <Badge tone="demo">Demo content</Badge>}
              {m.status === 'UPCOMING' && <Badge tone="warning">Upcoming</Badge>}
              {m.status === 'AIRING' && <Badge tone="success">Airing</Badge>}
              {m.contentRating && <span className="rounded border border-fg/30 px-1.5 text-xs">{m.contentRating}</span>}
              {m.releaseYear && <span>{m.releaseYear}</span>}
              {m.runtimeMinutes && <span className="flex items-center gap-1"><Clock className="size-3.5" />{formatRuntime(m.runtimeMinutes)}{series && ' / ep'}</span>}
              {m.originalLanguage && <span>{languageName(m.originalLanguage)}</span>}
            </div>
            <h1 className="mt-3 text-3xl md:text-5xl font-extrabold tracking-tight text-balance">{m.title}</h1>
            {m.originalTitle && m.originalTitle !== m.title && <p className="mt-1 text-fg/70">{m.originalTitle}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
              {m.communityRating > 0 && <span className="flex items-center gap-1.5"><RatingBadge value={m.communityRating} /><span className="text-muted">({m.ratingCount.toLocaleString()} ratings)</span></span>}
              {m.memberRating.count > 0 && <span className="text-muted">Community members: <span className="text-fg font-semibold">{m.memberRating.average}/10</span> ({m.memberRating.count})</span>}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">{m.genreList.map((g) => <Link key={g.slug} to={`/discover?genre=${g.slug}`} className="rounded-full border border-fg/20 px-3 py-0.5 text-xs hover:border-accent">{g.name}</Link>)}</div>
            <p className="mt-4 text-fg/85 leading-relaxed max-w-2xl">{m.synopsis}</p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {checking ? (
                <span className="flex items-center gap-2 rounded-lg border border-line bg-black/40 px-4 py-3 text-sm text-muted"><Spinner className="py-0" label="Checking providers" />Checking providers…</span>
              ) : playable ? (
                <Button size="lg" variant="light" icon={<Play className="size-5 fill-current" />} onClick={() => navigate(hasProgress ? resumeHref : series ? `/watch/${m.id}` : `/watch/${m.id}`)}>
                  {hasProgress ? 'Resume' : series ? 'Watch' : 'Watch now'}
                </Button>
              ) : (
                <span className="flex items-center gap-2 rounded-lg border border-line bg-black/40 px-4 py-3 text-sm text-muted"><Lock className="size-4" />{m.status === 'UPCOMING' ? 'Not released yet' : 'No authorized source'}</span>
              )}
              <Button size="lg" variant="secondary" icon={st?.onWatchlist ? <BookmarkCheck className="size-5 text-accent" /> : <Bookmark className="size-5" />} onClick={() => actions.toggleWatchlist(!st?.onWatchlist)} aria-pressed={!!st?.onWatchlist}>
                {st?.onWatchlist ? 'On watchlist' : 'Add to Watchlist'}
              </Button>
              <Button size="lg" variant="secondary" icon={<Heart className={cn('size-5', st?.isFavorite && 'fill-danger text-danger')} />} onClick={() => actions.toggleFavorite(!st?.isFavorite)} aria-pressed={!!st?.isFavorite} aria-label={st?.isFavorite ? 'Remove from favorites' : 'Add to favorites'}>
                <span className="hidden sm:inline">{st?.isFavorite ? 'Favorited' : 'Favorite'}</span>
              </Button>
              {m.trailerUrl && <a href={m.trailerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold hover:bg-fg/5"><Youtube className="size-5" />Trailer</a>}
            </div>
          </div>
        </div>
      </section>

      <div className="px-4 md:px-8 grid gap-10 lg:grid-cols-[1fr_320px]">
        <div className="space-y-12 min-w-0">
          {user && (
            <section aria-label="Your library" className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-xl border border-line bg-surface p-4">
              <label className="flex items-center gap-2 text-sm">Status
                <select value={st?.libraryStatus ?? ''} onChange={(e) => actions.setStatus((e.target.value || null) as LibraryStatus | null)}>
                  <option value="">Not in library</option>
                  {LIBRARY_STATUSES.map((s) => <option key={s} value={s}>{LIBRARY_STATUS_LABELS[s]}</option>)}
                </select>
              </label>
              <div className="flex items-center gap-2 text-sm"><span>Your rating</span><RatingInput value={st?.rating ?? null} onChange={(v) => actions.rate(v)} /></div>
              {st?.libraryStatus === 'COMPLETED' && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => actions.startRewatch()}>Rewatch{st.rewatchCount ? ` (${st.rewatchCount})` : ''}</Button>}
              <div className="ml-auto"><AddToListButton mediaId={m.id} title={m.title} /></div>
            </section>
          )}
          {series && <Seasons media={m} />}
          {m.cast.length > 0 && (
            <section aria-labelledby="cast-h">
              <h2 id="cast-h" className="text-xl font-semibold mb-4">Cast</h2>
              <div className="flex gap-4 overflow-x-auto scrollbar-none pb-2">
                {m.cast.map((c) => (
                  <div key={c.name + c.character} className="w-24 shrink-0 text-center">
                    <Avatar user={{ displayName: c.name, avatarUrl: c.profileUrl ?? null, username: '' }} size={80} className="mx-auto" />
                    <p className="mt-2 text-xs font-semibold leading-tight">{c.name}</p>
                    {c.character && <p className="text-[11px] text-muted leading-tight">{c.character}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}
          <Reviews media={m} />
        </div>
        <aside className="space-y-8">
          <WatchOptions key={m.id} mediaId={m.id} />
          <section className="rounded-xl border border-line bg-surface p-4">
            <h2 className="font-semibold mb-3">Playback sources</h2>
            {series ? (
              <p className="text-sm text-muted">{m.canCheckProviders ? 'Availability is listed per episode. Episodes without a known source are checked against the enabled providers when you open them.' : 'Availability is listed per episode.'}</p>
            ) : (
              <SourceList mediaId={m.id} playHref={(s) => `/watch/${m.id}?source=${s.id}`} />
            )}
          </section>
          <section className="rounded-xl border border-line bg-surface p-4 text-sm space-y-2">
            <h2 className="font-semibold mb-1">Details</h2>
            {m.alternativeTitles.length > 0 && <p><span className="text-muted">Also known as: </span>{m.alternativeTitles.join(' · ')}</p>}
            {m.releaseDate && <p><span className="text-muted">Released: </span>{new Date(m.releaseDate).toLocaleDateString(undefined, { dateStyle: 'long' })}</p>}
            {m.studios.length > 0 && <p><span className="text-muted">Studios: </span>{m.studios.join(', ')}</p>}
            {m.externalIds.length > 0 && <p><span className="text-muted">Sources: </span>{m.externalIds.map((e) => e.provider).join(', ')}</p>}
          </section>
          {user && (
            <section className="rounded-xl border border-line bg-surface p-4">
              <h2 className="font-semibold mb-3 flex items-center gap-2"><Users className="size-4" />Friends who watched</h2>
              {friends.data?.length ? (
                <ul className="space-y-2.5">
                  {friends.data.map((f) => (
                    <li key={f.user.id} className="flex items-center gap-2.5 text-sm">
                      <Avatar user={f.user} size={28} />
                      <Link to={`/profile/${f.user.username}`} className="font-medium hover:text-accent">{f.user.displayName}</Link>
                      <span className="ml-auto text-xs text-muted">{f.status === 'COMPLETED' ? 'Watched' : 'Watching'}{f.rating ? ` · ${f.rating}/10` : ''}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">None of the people you follow have watched this yet.</p>}
            </section>
          )}
        </aside>
      </div>
      <div className="mt-12"><MediaRow title="More like this" items={similar.data} loading={similar.isLoading} /></div>
    </div>
  );
}
