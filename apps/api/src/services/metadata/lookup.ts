import type { MetadataDetails, MetadataSearchResult, MetadataType } from '@nexus/shared';
import { unavailable } from '../../lib/errors.js';
import { anilistById, anilistConfigured, anilistSearch } from './anilist.js';
import { tmdbConfigured, tmdbDetails, tmdbSearchItems } from './tmdb.js';
import type { NormalizedMedia } from './types.js';

/**
 * Live, read-only lookups against TMDB (movies, TV) and AniList (anime). Nothing is added to the
 * local catalog; upstream responses are cached by the adapters (METADATA_CACHE_TTL_HOURS).
 */
function toResult(n: NormalizedMedia, mediaType: MetadataType, id: string): MetadataSearchResult {
  return {
    id,
    title: n.title,
    year: n.releaseDate?.getUTCFullYear() ?? null,
    mediaType,
    posterUrl: n.posterUrl ?? null,
    externalIds: {
      tmdbId: mediaType === 'anime' ? null : id,
      imdbId: n.otherIds?.find((o) => o.provider === 'IMDB')?.externalId ?? null,
      anilistId: mediaType === 'anime' ? id : null,
    },
  };
}

export async function searchMetadata(q: string, type: MetadataType | undefined, page: number): Promise<MetadataSearchResult[]> {
  const anime = async () => (await anilistSearch(q, page)).map((n) => toResult(n, 'anime', n.externalId!));
  const tmdb = async (kind?: 'movie' | 'tv') => (await tmdbSearchItems(q, kind, page)).map((r): MetadataSearchResult => ({
    id: String(r.id), title: r.title, year: r.year, mediaType: r.kind, posterUrl: r.posterUrl,
    externalIds: { tmdbId: String(r.id), imdbId: null, anilistId: null },
  }));
  if (type) return type === 'anime' ? anime() : tmdb(type);

  // Without a type, search every configured service; one failing must not hide the other's results.
  const searches = [...(tmdbConfigured() ? [tmdb()] : []), ...(anilistConfigured() ? [anime()] : [])];
  if (!searches.length) throw unavailable('No metadata service is configured (set TMDB_API_KEY or ANILIST_ENABLED=true)', 'PROVIDER_NOT_CONFIGURED');
  const settled = await Promise.allSettled(searches);
  const found = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (!found.length) throw (settled[0] as PromiseRejectedResult).reason;
  return found.flat();
}

export async function metadataDetails(type: MetadataType, id: number): Promise<MetadataDetails> {
  const n = type === 'anime' ? await anilistById(id) : await tmdbDetails(type, id);
  const seasons = (n.seasons ?? []).map((s) => ({
    number: s.number,
    title: s.title,
    airDate: s.airDate?.toISOString() ?? null,
    episodeCount: s.episodes.length,
    episodes: s.episodes.map((e) => ({ number: e.number, title: e.title, synopsis: e.synopsis ?? '', runtimeMinutes: e.runtimeMinutes ?? null, airDate: e.airDate?.toISOString() ?? null })),
  }));
  return {
    ...toResult(n, type, String(id)),
    originalTitle: n.originalTitle ?? null,
    synopsis: n.synopsis,
    backdropUrl: n.backdropUrl ?? null,
    trailerUrl: n.trailerUrl ?? null,
    genres: n.genres,
    status: n.status,
    releaseDate: n.releaseDate?.toISOString() ?? null,
    runtimeMinutes: n.runtimeMinutes ?? null,
    contentRating: n.contentRating ?? null,
    // Specials (season 0) are listed but not counted.
    episodeCount: seasons.filter((s) => s.number > 0).reduce((sum, s) => sum + s.episodeCount, 0),
    seasons,
  };
}
