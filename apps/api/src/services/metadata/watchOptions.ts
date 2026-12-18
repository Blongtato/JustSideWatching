import { prisma, type ExternalProvider, type MediaType } from '@nexus/database';
import type { WatchOptions } from '@nexus/shared';
import { notFound } from '../../lib/errors.js';
import { tmdbFindByImdb, tmdbWatchProviders, type TmdbRef } from './tmdb.js';

/** Finds the TMDB record for a catalog title from its stored external IDs. */
async function tmdbRef(type: MediaType, ids: Array<{ provider: ExternalProvider; externalId: string }>): Promise<TmdbRef | null> {
  const kind = type === 'MOVIE' || type === 'ANIME_FILM' ? 'movie' : 'tv';
  const own = /^(?:(movie|tv):)?(\d+)$/.exec(ids.find((i) => i.provider === 'TMDB')?.externalId ?? '');
  if (own) return { kind: (own[1] as TmdbRef['kind'] | undefined) ?? kind, id: Number(own[2]) };
  const imdb = ids.find((i) => i.provider === 'IMDB')?.externalId;
  return imdb ? tmdbFindByImdb(imdb, kind) : null;
}

/** Licensed services carrying a title in one country (TMDB watch providers, data by JustWatch). */
export async function watchOptions(mediaId: string, country: string): Promise<WatchOptions> {
  const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { type: true, externalIds: { select: { provider: true, externalId: true } } } });
  if (!media) throw notFound('Title');
  const ref = await tmdbRef(media.type, media.externalIds);
  const all = ref ? await tmdbWatchProviders(ref) : {};
  return { country, countries: Object.keys(all).sort(), link: all[country]?.link ?? null, services: all[country]?.services ?? [] };
}
