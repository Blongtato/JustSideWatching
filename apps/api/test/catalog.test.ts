import { describe, expect, it } from 'vitest';
import { http } from './helpers.js';

describe('media searching', () => {
  it('finds titles with typos (fuzzy matching)', async () => {
    const res = await http().get('/api/v1/search').query({ q: 'hollowmeer' });
    expect(res.status).toBe(200);
    expect(res.body.data.media[0].title).toBe('Hollowmere');
  });

  it('matches alternative and original titles', async () => {
    const alt = await http().get('/api/v1/search').query({ q: 'tetsu no hasu' });
    expect(alt.body.data.media.map((m: { title: string }) => m.title)).toContain('Iron Lotus');
    const orig = await http().get('/api/v1/media').query({ q: 'Expediente Cero' });
    expect(orig.body.data[0].title).toBe('Case File Zero');
  });

  it('searches users alongside titles', async () => {
    const res = await http().get('/api/v1/search').query({ q: 'sam' });
    expect(res.body.data.users.map((u: { username: string }) => u.username)).toContain('sam');
  });

  it('hides private profiles from fuzzy user search', async () => {
    const res = await http().get('/api/v1/users').query({ q: 'rile' });
    expect(res.body.data.map((u: { username: string }) => u.username)).not.toContain('riley');
  });

  it('combines filters and paginates', async () => {
    const res = await http().get('/api/v1/media').query({ type: 'ANIME_SERIES,ANIME_FILM', playable: 'true', pageSize: 2, sort: 'rating' });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ page: 1, pageSize: 2 });
    expect(res.body.meta.total).toBeGreaterThan(2);
    for (const m of res.body.data) {
      expect(['ANIME_SERIES', 'ANIME_FILM']).toContain(m.type);
      expect(m.isPlayable).toBe(true);
    }
    expect(res.body.data[0].communityRating).toBeGreaterThanOrEqual(res.body.data[1].communityRating);
    const page2 = await http().get('/api/v1/media').query({ type: 'ANIME_SERIES,ANIME_FILM', playable: 'true', pageSize: 2, sort: 'rating', page: 2 });
    expect(page2.body.data[0].id).not.toBe(res.body.data[0].id);
  });

  it('filters by genre, year, rating and language', async () => {
    const res = await http().get('/api/v1/media').query({ genre: 'mecha', yearFrom: 2023, minRating: 8, language: 'ja' });
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const m of res.body.data) {
      expect(m.genres).toContain('Mecha');
      expect(m.releaseYear).toBeGreaterThanOrEqual(2023);
      expect(m.communityRating).toBeGreaterThanOrEqual(8);
    }
  });

  it('separates metadata from playback availability', async () => {
    const upcoming = await http().get('/api/v1/media').query({ q: 'Beneath the Ice Shelf' });
    const m = upcoming.body.data[0];
    expect(m.isPlayable).toBe(false);
    const detail = await http().get(`/api/v1/media/${m.id}`);
    expect(detail.body.data.sources).toEqual([]);
    expect(detail.body.data.status).toBe('UPCOMING');
  });

  it('never exposes source locators to clients', async () => {
    const res = await http().get('/api/v1/media').query({ q: 'Last Train to Meridian' });
    const detail = await http().get(`/api/v1/media/${res.body.data[0].id}`);
    const json = JSON.stringify(detail.body);
    expect(detail.body.data.sources[0].provider).toBe('TORRENT');
    expect(json).not.toContain('locator');
    expect(json).not.toContain('.torrent');
    const sources = await http().get('/api/v1/sources').query({ mediaId: res.body.data[0].id });
    expect(JSON.stringify(sources.body)).not.toContain('locator');
  });

  it('returns seasons and episodes with playability', async () => {
    const res = await http().get('/api/v1/media').query({ q: 'District of Lights' });
    const detail = await http().get(`/api/v1/media/${res.body.data[0].id}`);
    const s1 = detail.body.data.seasons.find((s: { number: number }) => s.number === 1);
    const eps = await http().get(`/api/v1/seasons/${s1.id}/episodes`);
    expect(eps.body.data.episodes).toHaveLength(6);
    expect(eps.body.data.episodes[0].isPlayable).toBe(true);
    expect(eps.body.data.episodes[5].isPlayable).toBe(false);
    const ep = await http().get(`/api/v1/episodes/${eps.body.data.episodes[1].id}`);
    expect(ep.body.data.previous.number).toBe(1);
    expect(ep.body.data.next.number).toBe(3);
  });

  it('builds the homepage rows without credentials', async () => {
    const res = await http().get('/api/v1/media/home');
    expect(res.status).toBe(200);
    expect(res.body.data.hero.length).toBeGreaterThan(0);
    const keys = res.body.data.rows.map((r: { key: string }) => r.key);
    expect(keys).toEqual(expect.arrayContaining(['trending-movies', 'trending-tv', 'trending-anime', 'popular-week', 'recently-added', 'new-episodes']));
  });

  it('returns 404 for unknown titles', async () => {
    const res = await http().get('/api/v1/media/00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
  });
});
