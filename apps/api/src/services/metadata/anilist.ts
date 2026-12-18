import { fetch } from 'undici';
import { config } from '../../lib/config.js';
import { notFound, unavailable } from '../../lib/errors.js';
import { cached } from './cache.js';
import type { NormalizedMedia } from './types.js';

const ENDPOINT = 'https://graphql.anilist.co';
export const anilistConfigured = () => config.ANILIST_ENABLED;

const FIELDS = `
  id idMal format status episodes duration isAdult averageScore popularity
  title { romaji english native } synonyms description(asHtml: false)
  coverImage { extraLarge large } bannerImage trailer { id site }
  startDate { year month day } genres countryOfOrigin
  studios(isMain: true) { nodes { name } }
  characters(perPage: 10, sort: [ROLE, RELEVANCE]) { edges { role node { name { full } image { medium } } } }
  streamingEpisodes { title thumbnail }
`;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function gql<T = any>(query: string, variables: Record<string, unknown>): Promise<T> {
  if (!anilistConfigured()) throw unavailable('AniList integration is disabled (set ANILIST_ENABLED=true)', 'PROVIDER_NOT_CONFIGURED');
  return cached(`anilist:${query.length}:${JSON.stringify(variables)}`, async () => {
    const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15_000) });
    if (res.status === 429) throw unavailable('AniList rate limit reached, try again later', 'PROVIDER_RATE_LIMITED');
    if (res.status === 404) throw notFound('AniList title');
    const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (!res.ok || body.errors?.length) throw unavailable(`AniList request failed: ${body.errors?.[0]?.message ?? res.status}`, 'PROVIDER_ERROR');
    return body.data as T;
  });
}

function status(s: string): NormalizedMedia['status'] {
  return s === 'RELEASING' ? 'AIRING' : s === 'NOT_YET_RELEASED' ? 'UPCOMING' : s === 'CANCELLED' ? 'CANCELED' : s === 'FINISHED' ? 'ENDED' : 'RELEASED';
}

function clean(html: string | null): string {
  return (html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

export function normalizeAniList(m: any): NormalizedMedia {
  const film = m.format === 'MOVIE';
  const sd = m.startDate;
  const releaseDate = sd?.year ? new Date(Date.UTC(sd.year, (sd.month ?? 1) - 1, sd.day ?? 1)) : null;
  const titles = [m.title?.english, m.title?.romaji, m.title?.native, ...(m.synonyms ?? [])].filter(Boolean) as string[];
  const title = m.title?.english || m.title?.romaji || m.title?.native;
  const n: NormalizedMedia = {
    provider: 'ANILIST',
    externalId: String(m.id),
    otherIds: m.idMal ? [{ provider: 'MAL', externalId: String(m.idMal) }] : [],
    type: film ? 'ANIME_FILM' : 'ANIME_SERIES',
    title,
    originalTitle: m.title?.native ?? null,
    alternativeTitles: [...new Set(titles.filter((t) => t !== title))].slice(0, 15),
    synopsis: clean(m.description),
    posterUrl: m.coverImage?.extraLarge ?? m.coverImage?.large ?? null,
    backdropUrl: m.bannerImage ?? null,
    trailerUrl: m.trailer?.site === 'youtube' ? `https://www.youtube.com/watch?v=${m.trailer.id}` : null,
    releaseDate,
    runtimeMinutes: film ? m.duration : m.duration ?? null,
    contentRating: null,
    communityRating: m.averageScore ? m.averageScore / 10 : null,
    ratingCount: null,
    popularity: m.popularity ? m.popularity / 1000 : null,
    originalLanguage: m.countryOfOrigin === 'CN' ? 'zh' : m.countryOfOrigin === 'KR' ? 'ko' : 'ja',
    studios: (m.studios?.nodes ?? []).map((s: any) => s.name),
    cast: (m.characters?.edges ?? []).map((e: any) => ({ name: e.node?.name?.full, character: e.role === 'MAIN' ? 'Main' : 'Supporting', profileUrl: e.node?.image?.medium ?? null })).filter((c: any) => c.name),
    genres: m.genres ?? [],
    status: status(m.status),
  };
  if (!film && m.episodes) {
    const streaming = (m.streamingEpisodes ?? []) as Array<{ title: string; thumbnail: string }>;
    n.seasons = [{
      number: 1,
      title: 'Season 1',
      episodes: Array.from({ length: Math.min(m.episodes, 500) }, (_, i) => {
        const se = streaming.find((s) => new RegExp(`^Episode ${i + 1}\\b`).test(s.title));
        return { number: i + 1, title: se ? se.title.replace(/^Episode \d+\s*-\s*/, '') : `Episode ${i + 1}`, thumbnailUrl: se?.thumbnail ?? null, runtimeMinutes: m.duration ?? null };
      }),
    }];
  }
  return n;
}

export async function anilistTrending(page = 1, perPage = 25): Promise<NormalizedMedia[]> {
  const data = await gql(`query ($page: Int, $perPage: Int) { Page(page: $page, perPage: $perPage) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${FIELDS} } } }`, { page, perPage });
  return (data.Page?.media ?? []).map(normalizeAniList);
}

export async function anilistSearch(search: string, page = 1): Promise<NormalizedMedia[]> {
  const data = await gql(`query ($search: String, $page: Int) { Page(page: $page, perPage: 20) { media(type: ANIME, search: $search, isAdult: false) { ${FIELDS} } } }`, { search, page });
  return (data.Page?.media ?? []).map(normalizeAniList);
}

export async function anilistById(id: number): Promise<NormalizedMedia> {
  const data = await gql(`query ($id: Int) { Media(id: $id, type: ANIME) { ${FIELDS} } }`, { id });
  if (!data.Media || data.Media.isAdult) throw notFound('AniList title');
  return normalizeAniList(data.Media);
}
