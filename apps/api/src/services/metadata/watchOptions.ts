import { prisma, type ExternalProvider, type Media } from '@nexus/database';
import type { WatchOptions } from '@nexus/shared';
import { notFound } from '../../lib/errors.js';
import { tmdbFindByImdb, tmdbSearchItems, tmdbWatchProviders, type TmdbRef } from './tmdb.js';

type Title = Pick<Media, 'type' | 'title' | 'originalTitle' | 'originalLanguage' | 'releaseYear'>;

const kindOf = (type: Media['type']): TmdbRef['kind'] => (type === 'MOVIE' || type === 'ANIME_FILM' ? 'movie' : 'tv');
/** AniList adds the year to tell remakes apart ("Hunter x Hunter (2011)"); TMDB does not. */
const withoutYear = (title: string) => title.replace(/\s*[(（]\d{4}[)）]\s*$/, '');
/** Comparison key that, unlike normalizeTitle, keeps Japanese and other non-Latin text. */
const titleKey = (title: string) =>
  withoutYear(title).replace(/×/g, 'x').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');

/**
 * Finds the TMDB record of an anime known only to AniList / MAL. A wrong match would show links for
 * another show, so it needs the same title, language and animation genre, a release year within one,
 * and a single candidate. Alternative titles are ignored: AniList synonyms can name other shows.
 */
export async function matchAnime(m: Title): Promise<TmdbRef | null> {
  if (!m.releaseYear) return null;
  const names = [m.title, m.originalTitle].filter((t): t is string => !!t);
  const keys = new Set(names.map(titleKey).filter(Boolean));
  for (const query of new Set(names.map(withoutYear))) {
    const found = (await tmdbSearchItems(query, kindOf(m.type))).filter((r) =>
      r.animated && r.originalLanguage === m.originalLanguage && r.year !== null && Math.abs(r.year - m.releaseYear!) <= 1
      && [r.title, r.originalTitle].some((t) => t && keys.has(titleKey(t))));
    const sameYear = found.filter((r) => r.year === m.releaseYear);
    const [hit, ...others] = sameYear.length ? sameYear : found;
    if (others.length) return null;
    if (hit) return { kind: hit.kind, id: hit.id };
  }
  return null;
}

/** Finds the TMDB record for a catalog title, from its stored external IDs where possible. */
async function tmdbRef(media: Title, ids: Array<{ provider: ExternalProvider; externalId: string }>): Promise<TmdbRef | null> {
  const kind = kindOf(media.type);
  const own = /^(?:(movie|tv):)?(\d+)$/.exec(ids.find((i) => i.provider === 'TMDB')?.externalId ?? '');
  if (own) return { kind: (own[1] as TmdbRef['kind'] | undefined) ?? kind, id: Number(own[2]) };
  const imdb = ids.find((i) => i.provider === 'IMDB')?.externalId;
  if (imdb) return tmdbFindByImdb(imdb, kind);
  return media.type === 'ANIME_SERIES' || media.type === 'ANIME_FILM' ? matchAnime(media) : null;
}

/** Licensed services carrying a title in one country (TMDB watch providers, data by JustWatch). */
export async function watchOptions(mediaId: string, country: string): Promise<WatchOptions> {
  const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { type: true, title: true, originalTitle: true, originalLanguage: true, releaseYear: true, externalIds: { select: { provider: true, externalId: true } } } });
  if (!media) throw notFound('Title');
  const ref = await tmdbRef(media, media.externalIds);
  const all = ref ? await tmdbWatchProviders(ref) : {};
  return { country, matched: !!ref, countries: Object.keys(all).sort(), link: all[country]?.link ?? null, services: all[country]?.services ?? [] };
}
