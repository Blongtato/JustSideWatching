import { fetch } from 'undici';
import type { WatchOffer, WatchService } from '@nexus/shared';
import { config } from '../../lib/config.js';
import { notFound, unavailable } from '../../lib/errors.js';
import { cached } from './cache.js';
import type { NormalizedMedia } from './types.js';

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

export const tmdbConfigured = () => !!(config.TMDB_API_KEY || config.TMDB_READ_TOKEN);

/* eslint-disable @typescript-eslint/no-explicit-any */
async function tmdb<T = any>(pathname: string, params: Record<string, string | number> = {}): Promise<T> {
  if (!tmdbConfigured()) throw unavailable('TMDB is not configured (set TMDB_API_KEY or TMDB_READ_TOKEN)', 'PROVIDER_NOT_CONFIGURED');
  const url = new URL(BASE + pathname);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  if (config.TMDB_API_KEY && !config.TMDB_READ_TOKEN) url.searchParams.set('api_key', config.TMDB_API_KEY);
  const key = `tmdb:${pathname}?${Object.entries(params).map(([k, v]) => `${k}=${v}`).sort().join('&')}`;
  return cached(key, async () => {
    const res = await fetch(url, { headers: { accept: 'application/json', ...(config.TMDB_READ_TOKEN ? { authorization: `Bearer ${config.TMDB_READ_TOKEN}` } : {}) }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 429) throw unavailable('TMDB rate limit reached, try again later', 'PROVIDER_RATE_LIMITED');
    if (res.status === 404) throw notFound('TMDB title');
    if (!res.ok) throw unavailable(`TMDB request failed with HTTP ${res.status}`, 'PROVIDER_ERROR');
    return (await res.json()) as T;
  });
}

const img = (p: string | null | undefined, size: string) => (p ? `${IMG}/${size}${p}` : null);
const date = (s?: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);

function trailer(videos: any): string | null {
  const v = (videos?.results ?? []).find((x: any) => x.site === 'YouTube' && x.type === 'Trailer') ?? (videos?.results ?? []).find((x: any) => x.site === 'YouTube');
  return v ? `https://www.youtube.com/watch?v=${v.key}` : null;
}

function isAnime(item: any): boolean {
  const genres: number[] = item.genre_ids ?? (item.genres ?? []).map((g: any) => g.id);
  return item.original_language === 'ja' && genres.includes(16);
}

function status(s?: string): NormalizedMedia['status'] {
  switch (s) {
    case 'Returning Series': case 'In Production': return 'AIRING';
    case 'Ended': return 'ENDED';
    case 'Canceled': return 'CANCELED';
    case 'Planned': case 'Post Production': case 'Rumored': return 'UPCOMING';
    default: return 'RELEASED';
  }
}

export async function tmdbDetails(kind: 'movie' | 'tv', id: string | number, withEpisodes = true): Promise<NormalizedMedia> {
  const d = await tmdb(`/${kind}/${id}`, { append_to_response: kind === 'movie' ? 'credits,videos,alternative_titles,release_dates' : 'credits,videos,alternative_titles,content_ratings,external_ids' });
  const anime = isAnime(d);
  const imdbId = d.imdb_id || d.external_ids?.imdb_id; // TV titles only carry it in external_ids
  const alt: string[] = (d.alternative_titles?.titles ?? d.alternative_titles?.results ?? []).map((t: any) => t.title).filter(Boolean).slice(0, 15);
  const base: NormalizedMedia = {
    provider: 'TMDB',
    externalId: `${kind}:${d.id}`,
    otherIds: imdbId ? [{ provider: 'IMDB', externalId: imdbId }] : [],
    type: kind === 'movie' ? (anime ? 'ANIME_FILM' : 'MOVIE') : anime ? 'ANIME_SERIES' : 'TV',
    title: d.title ?? d.name,
    originalTitle: d.original_title ?? d.original_name ?? null,
    alternativeTitles: alt,
    synopsis: d.overview ?? '',
    posterUrl: img(d.poster_path, 'w500'),
    backdropUrl: img(d.backdrop_path, 'w1280'),
    trailerUrl: trailer(d.videos),
    releaseDate: date(d.release_date ?? d.first_air_date),
    runtimeMinutes: d.runtime ?? d.episode_run_time?.[0] ?? null,
    contentRating:
      kind === 'movie'
        ? (d.release_dates?.results ?? []).find((r: any) => r.iso_3166_1 === 'US')?.release_dates?.find((x: any) => x.certification)?.certification ?? null
        : (d.content_ratings?.results ?? []).find((r: any) => r.iso_3166_1 === 'US')?.rating ?? null,
    communityRating: d.vote_average ?? null,
    ratingCount: d.vote_count ?? null,
    popularity: d.popularity ?? null,
    originalLanguage: d.original_language ?? null,
    studios: (d.production_companies ?? []).map((c: any) => c.name).slice(0, 6),
    cast: (d.credits?.cast ?? []).slice(0, 15).map((c: any) => ({ name: c.name, character: c.character, profileUrl: img(c.profile_path, 'w185') })),
    genres: (d.genres ?? []).map((g: any) => g.name),
    status: kind === 'movie' ? (d.status === 'Released' ? 'RELEASED' : 'UPCOMING') : status(d.status),
  };
  if (kind === 'tv' && withEpisodes) {
    base.seasons = [];
    for (const s of (d.seasons ?? []).slice(0, 30)) {
      const sd = await tmdb(`/tv/${d.id}/season/${s.season_number}`);
      base.seasons.push({
        number: s.season_number,
        title: s.name,
        synopsis: s.overview ?? '',
        posterUrl: img(s.poster_path, 'w342'),
        airDate: date(s.air_date),
        episodes: (sd.episodes ?? []).map((e: any) => ({ number: e.episode_number, title: e.name, synopsis: e.overview ?? '', thumbnailUrl: img(e.still_path, 'w300'), runtimeMinutes: e.runtime ?? null, airDate: date(e.air_date) })),
      });
    }
  }
  return base;
}

export async function tmdbTrending(kind: 'movie' | 'tv', page = 1): Promise<Array<{ kind: 'movie' | 'tv'; id: number }>> {
  const r = await tmdb(`/trending/${kind}/week`, { page });
  return (r.results ?? []).filter((x: any) => !x.adult).map((x: any) => ({ kind, id: x.id }));
}

export async function tmdbSearch(query: string, page = 1): Promise<Array<{ kind: 'movie' | 'tv'; id: number }>> {
  const r = await tmdb('/search/multi', { query, page, include_adult: 'false' });
  return (r.results ?? []).filter((x: any) => x.media_type === 'movie' || x.media_type === 'tv').map((x: any) => ({ kind: x.media_type, id: x.id }));
}

export interface TmdbSearchItem { kind: 'movie' | 'tv'; id: number; title: string; originalTitle: string | null; year: number | null; posterUrl: string | null; originalLanguage: string | null; animated: boolean }

/** Search results as TMDB lists them (no detail requests), optionally limited to one kind. */
export async function tmdbSearchItems(query: string, kind?: 'movie' | 'tv', page = 1): Promise<TmdbSearchItem[]> {
  const r = await tmdb(`/search/${kind ?? 'multi'}`, { query, page, include_adult: 'false' });
  return (r.results ?? []).map((x: any) => ({ ...x, media_type: kind ?? x.media_type })).filter((x: any) => x.media_type === 'movie' || x.media_type === 'tv').map((x: any) => ({
    kind: x.media_type, id: x.id, title: x.title ?? x.name, year: date(x.release_date || x.first_air_date)?.getUTCFullYear() ?? null, posterUrl: img(x.poster_path, 'w500'),
    originalTitle: x.original_title ?? x.original_name ?? null, originalLanguage: x.original_language ?? null, animated: (x.genre_ids ?? []).includes(16),
  }));
}

export interface TmdbRef { kind: 'movie' | 'tv'; id: number }

export async function tmdbFindByImdb(imdbId: string, kind: TmdbRef['kind']): Promise<TmdbRef | null> {
  const r = await tmdb(`/find/${encodeURIComponent(imdbId)}`, { external_source: 'imdb_id' });
  const hit = r[`${kind}_results`]?.[0];
  return hit ? { kind, id: hit.id } : null;
}

const OFFERS: Array<[string, WatchOffer]> = [['flatrate', 'stream'], ['free', 'free'], ['ads', 'ads'], ['rent', 'rent'], ['buy', 'buy']];

/** Licensed services per country. TMDB links to its own page for the title, not to each service. */
export async function tmdbWatchProviders(ref: TmdbRef): Promise<Record<string, { link: string | null; services: WatchService[] }>> {
  const r = await tmdb(`/${ref.kind}/${ref.id}/watch/providers`);
  return Object.fromEntries(Object.entries<any>(r.results ?? {}).map(([country, c]) => [country, {
    link: typeof c.link === 'string' && c.link.startsWith('https://www.themoviedb.org/') ? c.link : null,
    services: OFFERS.flatMap(([key, offer]) => (c[key] ?? []).map((p: any): WatchService => ({ name: p.provider_name, logoUrl: img(p.logo_path, 'w92'), offer }))),
  }]));
}
