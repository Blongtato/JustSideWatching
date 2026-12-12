import { useQuery } from '@tanstack/react-query';
import type { HomeFeed, MediaType } from '@nexus/shared';
import { CatalogResults } from '@/components/CatalogResults';
import { FilterPanel, useCatalogParams } from '@/components/Filters';
import { MediaRow } from '@/components/MediaRow';
import { api } from '@/services/api';

const KINDS: Record<'movies' | 'tv' | 'anime', { title: string; blurb: string; types: MediaType[]; row: string }> = {
  movies: { title: 'Movies', blurb: 'Feature films from every corner of the catalog.', types: ['MOVIE'], row: 'trending-movies' },
  tv: { title: 'TV Shows', blurb: 'Series to binge, season by season.', types: ['TV'], row: 'trending-tv' },
  anime: { title: 'Anime', blurb: 'Anime series and films, with original and alternative titles.', types: ['ANIME_SERIES', 'ANIME_FILM'], row: 'trending-anime' },
};

export default function BrowsePage({ kind }: { kind: keyof typeof KINDS }) {
  const k = KINDS[kind];
  const ctl = useCatalogParams(kind === 'anime' ? undefined : k.types);
  const home = useQuery({ queryKey: ['home', 'browse'], queryFn: () => api.get<HomeFeed>('/media/home'), staleTime: 60_000 });
  const trending = home.data?.rows.find((r) => r.key === k.row);
  const query = { ...ctl.query, type: kind === 'anime' ? (ctl.state.type.length ? ctl.state.type : k.types) : k.types };
  return (
    <div className="py-8 space-y-8">
      <header className="px-4 md:px-8">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight">{k.title}</h1>
        <p className="mt-1 text-muted">{k.blurb}</p>
      </header>
      <MediaRow title={`Trending ${k.title}`} items={trending?.items} loading={home.isLoading} />
      <div className="px-4 md:px-8 space-y-6">
        <FilterPanel ctl={ctl} showTypes={kind === 'anime'} />
        <CatalogResults query={query} />
      </div>
    </div>
  );
}
