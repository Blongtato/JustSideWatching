import type { UserStats } from '@nexus/shared';

export function StatsPanel({ stats }: { stats: UserStats }) {
  const hours = Math.floor(stats.totalWatchMinutes / 60);
  const items = [
    { label: 'Titles watched', value: stats.totalTitlesWatched },
    { label: 'Movies completed', value: stats.moviesCompleted },
    { label: 'TV completed', value: stats.tvCompleted },
    { label: 'Anime completed', value: stats.animeCompleted },
    { label: 'Episodes watched', value: stats.episodesWatched },
    { label: 'Watch time', value: hours ? `${hours}h ${stats.totalWatchMinutes % 60}m` : `${stats.totalWatchMinutes}m` },
    { label: 'Average rating', value: stats.averageRating ? `${stats.averageRating}/10` : '—' },
    { label: 'Reviews', value: stats.reviewsCount },
  ];
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {items.map((i) => (
          <div key={i.label} className="rounded-xl border border-line bg-surface px-4 py-3">
            <dt className="text-xs text-muted">{i.label}</dt>
            <dd className="mt-1 text-xl font-bold tabular-nums">{i.value}</dd>
          </div>
        ))}
      </dl>
      {stats.favoriteGenres.length > 0 && (
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-muted mb-3">Favorite genres</p>
          <div className="space-y-2">
            {stats.favoriteGenres.map((g) => (
              <div key={g.name} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 truncate">{g.name}</span>
                <div className="h-2 flex-1 rounded-full bg-white/5"><div className="h-full rounded-full bg-accent" style={{ width: `${(g.count / stats.favoriteGenres[0].count) * 100}%` }} /></div>
                <span className="w-6 text-right text-xs text-muted tabular-nums">{g.count}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
