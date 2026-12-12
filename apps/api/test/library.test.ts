import { describe, expect, it } from 'vitest';
import { auth, http, mediaId, newUser } from './helpers.js';

describe('watchlist management', () => {
  it('adds, lists and removes watchlist items', async () => {
    const u = await newUser('wl');
    const id = await mediaId('Paper Harbor');
    const add = await http().post('/api/v1/library/watchlist').set(auth(u.token)).send({ mediaId: id });
    expect(add.status).toBe(200);
    expect(add.body.data.onWatchlist).toBe(true);
    // Idempotent
    await http().post('/api/v1/library/watchlist').set(auth(u.token)).send({ mediaId: id });
    const list = await http().get('/api/v1/library/watchlist').set(auth(u.token));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].media.title).toBe('Paper Harbor');
    const del = await http().delete(`/api/v1/library/watchlist/${id}`).set(auth(u.token));
    expect(del.body.data.onWatchlist).toBe(false);
    expect((await http().get('/api/v1/library/watchlist').set(auth(u.token))).body.data).toHaveLength(0);
  });

  it('supports statuses, favorites, ratings and rewatch tracking', async () => {
    const u = await newUser('lib');
    const id = await mediaId('Wild Orchard');
    await http().put(`/api/v1/library/${id}`).set(auth(u.token)).send({ status: 'COMPLETED' });
    await http().put(`/api/v1/library/${id}/favorite`).set(auth(u.token));
    await http().put(`/api/v1/media/${id}/rating`).set(auth(u.token)).send({ score: 9 });
    const rew = await http().put(`/api/v1/library/${id}`).set(auth(u.token)).send({ rewatch: true });
    expect(rew.body.data).toMatchObject({ libraryStatus: 'WATCHING', isFavorite: true, rating: 9, rewatchCount: 1 });
    const favs = await http().get('/api/v1/library').set(auth(u.token)).query({ favorites: 'true' });
    expect(favs.body.data[0].isFavorite).toBe(true);
    const bad = await http().put(`/api/v1/media/${id}/rating`).set(auth(u.token)).send({ score: 11 });
    expect(bad.status).toBe(400);
  });
});

describe('viewing progress persistence', () => {
  it('saves progress, resumes across sessions and completes at 90%', async () => {
    const u = await newUser('progress');
    const id = await mediaId('Night Signal');
    const save = await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: id, positionSeconds: 1200, durationSeconds: 6000 });
    expect(save.body.data).toMatchObject({ positionSeconds: 1200, completed: false });
    // A brand-new login (new session) sees the same position.
    const relog = await http().post('/api/v1/auth/login').send({ identifier: u.username, password: 'password123' });
    const p = await http().get(`/api/v1/progress/${id}`).set(auth(relog.body.data.accessToken));
    expect(p.body.data[0]).toMatchObject({ episodeId: null, positionSeconds: 1200 });
    const cw = await http().get('/api/v1/progress/continue').set(auth(u.token));
    expect(cw.body.data.map((c: { media: { id: string } }) => c.media.id)).toContain(id);
    const state1 = await http().get(`/api/v1/media/${id}`).set(auth(u.token));
    expect(state1.body.data.userState.libraryStatus).toBe('WATCHING');

    const done = await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: id, positionSeconds: 5400, durationSeconds: 6000 });
    expect(done.body.data).toMatchObject({ completed: true, newlyCompleted: true });
    const state2 = await http().get(`/api/v1/media/${id}`).set(auth(u.token));
    expect(state2.body.data.userState.libraryStatus).toBe('COMPLETED');
    const hist = await http().get('/api/v1/history').set(auth(u.token));
    expect(hist.body.data[0]).toMatchObject({ completed: true });
    const cw2 = await http().get('/api/v1/progress/continue').set(auth(u.token));
    expect(cw2.body.data.map((c: { media: { id: string } }) => c.media.id)).not.toContain(id);
  });

  it('tracks episode completion independently and requires an episode for series', async () => {
    const u = await newUser('episodes');
    const id = await mediaId('Orbit Kitchen');
    const detail = await http().get(`/api/v1/media/${id}`);
    const eps = (await http().get(`/api/v1/seasons/${detail.body.data.seasons[0].id}/episodes`)).body.data.episodes;
    const missing = await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: id, positionSeconds: 10, durationSeconds: 100 });
    expect(missing.status).toBe(400);
    await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: id, episodeId: eps[0].id, positionSeconds: 95, durationSeconds: 100 });
    await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: id, episodeId: eps[1].id, positionSeconds: 30, durationSeconds: 100 });
    const season = await http().get(`/api/v1/seasons/${detail.body.data.seasons[0].id}/episodes`).set(auth(u.token));
    expect(season.body.data.episodes[0].progress.completed).toBe(true);
    expect(season.body.data.episodes[1].progress).toMatchObject({ completed: false, positionSeconds: 30 });
    expect(season.body.data.episodes[2].progress).toBeNull();
    const state = await http().get(`/api/v1/media/${id}`).set(auth(u.token));
    expect(state.body.data.userState.libraryStatus).toBe('WATCHING'); // series not finished
    // Episode from another series is rejected
    const other = await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: await mediaId('Night Signal'), episodeId: eps[0].id, positionSeconds: 1, durationSeconds: 10 });
    expect(other.status).toBe(400);
  });

  it('computes statistics', async () => {
    const u = await newUser('stats');
    const id = await mediaId('Paper Moon Express');
    await http().put('/api/v1/progress').set(auth(u.token)).send({ mediaId: id, positionSeconds: 5000, durationSeconds: 5400 });
    const s = await http().get('/api/v1/library/stats').set(auth(u.token));
    expect(s.body.data.animeCompleted).toBe(1);
    expect(s.body.data.totalTitlesWatched).toBe(1);
    expect(s.body.data.totalWatchMinutes).toBeGreaterThan(80);
    expect(s.body.data.favoriteGenres.map((g: { name: string }) => g.name)).toContain('Animation');
  });
});
