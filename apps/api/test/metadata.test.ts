import { prisma } from '@nexus/database';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/lib/config.js';
import { http, login } from './helpers.js';

const original = { dispatcher: getGlobalDispatcher(), key: config.TMDB_API_KEY, token: config.TMDB_READ_TOKEN, anilist: config.ANILIST_ENABLED };
let agent: MockAgent;
let token: string;
const get = (path: string, query = {}) => http().get(`/api/v1/metadata${path}`).set({ Authorization: `Bearer ${token}` }).query(query);
const tmdb = (path: string, status: number, body: object) =>
  agent.get('https://api.themoviedb.org').intercept({ path: (p) => p.split('?')[0] === `/3${path}` }).reply(status, body);
const anilist = (status: number, body: object) =>
  agent.get('https://graphql.anilist.co').intercept({ path: '/', method: 'POST' }).reply(status, body);

const anime = { id: 77, idMal: 88, format: 'TV', status: 'FINISHED', episodes: 2, duration: 24, isAdult: false, title: { english: 'Test Anime' }, startDate: { year: 2021, month: 4, day: 1 }, genres: ['Drama'] };

beforeAll(async () => { token = (await login('alex')).token; });
beforeEach(async () => {
  await prisma.metadataCache.deleteMany({ where: { OR: [{ key: { startsWith: 'tmdb:' } }, { key: { startsWith: 'anilist:' } }] } });
  agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  Object.assign(config, { TMDB_API_KEY: 'test-key', TMDB_READ_TOKEN: undefined, ANILIST_ENABLED: true });
});
afterAll(() => {
  setGlobalDispatcher(original.dispatcher);
  Object.assign(config, { TMDB_API_KEY: original.key, TMDB_READ_TOKEN: original.token, ANILIST_ENABLED: original.anilist });
});

describe('live metadata lookup', () => {
  it('requires sign-in and validates input', async () => {
    expect((await http().get('/api/v1/metadata/search').query({ q: 'x' })).status).toBe(401);
    expect((await get('/search')).status).toBe(400);
    expect((await get('/search', { q: 'x', type: 'music' })).status).toBe(400);
    expect((await get('/details/movie/abc')).status).toBe(400);
  });

  it('normalizes TMDB results and caches them', async () => {
    tmdb('/search/movie', 200, { results: [{ id: 5, title: 'Test Film', release_date: '2020-02-03', poster_path: '/p.jpg' }, { id: 6, title: 'Undated', release_date: '' }] });
    const first = await get('/search', { q: 'test', type: 'movie' });
    expect(first.status).toBe(200);
    expect(first.body.data[0]).toEqual({ id: '5', title: 'Test Film', year: 2020, mediaType: 'movie', posterUrl: 'https://image.tmdb.org/t/p/w500/p.jpg', externalIds: { tmdbId: '5', imdbId: null, anilistId: null } });
    expect(first.body.data[1].year).toBeNull();
    // The interceptor answers once, so a second upstream request would fail.
    expect((await get('/search', { q: 'test', type: 'movie' })).body).toEqual(first.body);
  });

  it('searches every service without a type and survives one failing', async () => {
    tmdb('/search/multi', 200, { results: [{ id: 9, media_type: 'tv', name: 'Test Show', first_air_date: '2019-01-01' }, { id: 1, media_type: 'person', name: 'Someone' }] });
    anilist(200, { data: { Page: { media: [anime] } } });
    const both = await get('/search', { q: 'both' });
    expect(both.body.data.map((r: { mediaType: string; id: string }) => `${r.mediaType}:${r.id}`)).toEqual(['tv:9', 'anime:77']);
    tmdb('/search/multi', 500, {});
    anilist(200, { data: { Page: { media: [anime] } } });
    const partial = await get('/search', { q: 'partial' });
    expect(partial.status).toBe(200);
    expect(partial.body.data.map((r: { id: string }) => r.id)).toEqual(['77']);
  });

  it('returns TV details with the IMDb ID, seasons and an episode count without specials', async () => {
    tmdb('/tv/9', 200, { id: 9, name: 'Test Show', overview: 'About tests.', first_air_date: '2019-01-01', status: 'Ended', external_ids: { imdb_id: 'tt0000009' }, seasons: [{ season_number: 0, name: 'Specials' }, { season_number: 1, name: 'Season 1' }] });
    tmdb('/tv/9/season/0', 200, { episodes: [{ episode_number: 1, name: 'Extra' }] });
    tmdb('/tv/9/season/1', 200, { episodes: [{ episode_number: 1, name: 'One', air_date: '2019-01-01' }, { episode_number: 2, name: 'Two' }] });
    const res = await get('/details/tv/9');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: '9', title: 'Test Show', synopsis: 'About tests.', status: 'ENDED', episodeCount: 2, externalIds: { tmdbId: '9', imdbId: 'tt0000009' } });
    expect(res.body.data.seasons.map((s: { episodeCount: number }) => s.episodeCount)).toEqual([1, 2]);
  });

  it('returns anime details', async () => {
    anilist(200, { data: { Media: anime } });
    const res = await get('/details/anime/77');
    expect(res.body.data).toMatchObject({ title: 'Test Anime', year: 2021, episodeCount: 2, externalIds: { tmdbId: null, anilistId: '77' } });
  });

  it('distinguishes unknown titles from unconfigured services', async () => {
    tmdb('/movie/404', 404, {});
    expect((await get('/details/movie/404')).status).toBe(404);
    anilist(404, { data: { Media: null }, errors: [{ message: 'Not Found.' }] });
    expect((await get('/details/anime/404')).status).toBe(404);
    Object.assign(config, { TMDB_API_KEY: undefined, ANILIST_ENABLED: false });
    for (const r of [await get('/search', { q: 'x' }), await get('/search', { q: 'x', type: 'anime' }), await get('/details/movie/1')]) {
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('PROVIDER_NOT_CONFIGURED');
    }
  });
});

describe('where to watch', () => {
  const US = { link: 'https://www.themoviedb.org/movie/5/watch?locale=US', flatrate: [{ provider_name: 'Example+', logo_path: '/e.jpg' }], rent: [{ provider_name: 'Example Store', logo_path: null }] };
  const options = (id: string, query = {}) => http().get(`/api/v1/media/${id}/watch-options`).query(query);
  const title = (externalIds: Array<{ provider: 'TMDB' | 'IMDB'; externalId: string }>) =>
    prisma.media.create({ data: { type: 'MOVIE', title: 'Watch Options Test', synopsis: '', searchText: 'watch options test', externalIds: { create: externalIds } } });

  it('lists services for the requested country', async () => {
    const m = await title([{ provider: 'TMDB', externalId: 'movie:990005' }]);
    try {
      tmdb('/movie/990005/watch/providers', 200, { results: { US, GB: { link: 'https://evil.example/x', buy: [{ provider_name: 'UK Store' }] } } });
      const us = await options(m.id);
      expect(us.status).toBe(200);
      expect(us.body.data).toEqual({
        country: 'US', matched: true, countries: ['GB', 'US'], link: US.link,
        services: [{ name: 'Example+', logoUrl: 'https://image.tmdb.org/t/p/w92/e.jpg', offer: 'stream' }, { name: 'Example Store', logoUrl: null, offer: 'rent' }],
      });
      // Served from the cache; links to other hosts are dropped.
      expect((await options(m.id, { country: 'gb' })).body.data).toMatchObject({ country: 'GB', link: null, services: [{ name: 'UK Store', offer: 'buy' }] });
      expect((await options(m.id, { country: 'FR' })).body.data).toMatchObject({ link: null, services: [] });
      expect((await options(m.id, { country: 'USA' })).status).toBe(400);
    } finally { await prisma.media.delete({ where: { id: m.id } }); }
  });

  it('finds the title by IMDb ID when it has no TMDB ID', async () => {
    const m = await title([{ provider: 'IMDB', externalId: 'tt9900006' }]);
    try {
      tmdb('/find/tt9900006', 200, { movie_results: [{ id: 990006 }], tv_results: [] });
      tmdb('/movie/990006/watch/providers', 200, { results: { US } });
      expect((await options(m.id)).body.data.services).toHaveLength(2);
    } finally { await prisma.media.delete({ where: { id: m.id } }); }
  });

  describe('anime without a TMDB or IMDb ID', () => {
    const anilistOnly = (data: object) => prisma.media.create({ data: { type: 'ANIME_SERIES', title: 'Robo x Robo (2011)', originalTitle: 'ロボ×ロボ (2011)', alternativeTitles: ['Other Show'], originalLanguage: 'ja', releaseYear: 2011, synopsis: '', searchText: 'robo', externalIds: { create: [{ provider: 'ANILIST', externalId: '99000077' }] }, ...data } });
    const hit = (id: number, over = {}) => ({ id, name: 'Robo x Robo', original_name: 'ロボ×ロボ', first_air_date: '2011-10-02', original_language: 'ja', genre_ids: [16], ...over });
    const check = async (data: object, ...searches: object[][]) => {
      for (const results of searches) tmdb('/search/tv', 200, { results });
      const m = await anilistOnly(data);
      try { return (await options(m.id)).body.data; } finally { await prisma.media.delete({ where: { id: m.id } }); }
    };

    it('picks the right version by title and year', async () => {
      tmdb('/tv/2/watch/providers', 200, { results: { US } });
      const d = await check({}, [hit(1, { first_air_date: '1999-10-16' }), hit(2), hit(3, { first_air_date: '2012-01-01' })]);
      expect(d).toMatchObject({ matched: true, link: US.link });
      expect(d.services).toHaveLength(2);
    });

    it('matches on the Japanese title when the English one differs', async () => {
      tmdb('/tv/4/watch/providers', 200, { results: { US } });
      expect((await check({ title: 'Robots (2011)' }, [], [hit(4)])).matched).toBe(true);
    });

    it('rejects live action, other titles, alternative names and ambiguous results', async () => {
      const wrong = [hit(5, { genre_ids: [18] }), hit(6, { original_language: 'en' }), hit(7, { name: 'Robo x Robo 2', original_name: 'ロボ×ロボ2' }), hit(8, { name: 'Other Show', original_name: 'Other Show' }), hit(9, { first_air_date: '' })];
      expect(await check({}, wrong, wrong)).toEqual({ country: 'US', matched: false, countries: [], link: null, services: [] });
      await prisma.metadataCache.deleteMany({ where: { key: { startsWith: 'tmdb:' } } });
      expect((await check({}, [hit(10), hit(11)])).matched).toBe(false);
    });
  });

  it('returns no options without a usable ID, and 404 for unknown titles', async () => {
    const m = await title([]);
    try {
      expect((await options(m.id)).body.data).toEqual({ country: 'US', matched: false, countries: [], link: null, services: [] });
    } finally { await prisma.media.delete({ where: { id: m.id } }); }
    expect((await options('00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});
