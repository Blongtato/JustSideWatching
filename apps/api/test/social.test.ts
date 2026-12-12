import { describe, expect, it } from 'vitest';
import { auth, http, login, mediaId, newUser } from './helpers.js';

describe('following and unfollowing', () => {
  it('follows, prevents duplicates and self-follows, notifies, and unfollows', async () => {
    const a = await newUser('fa');
    const b = await newUser('fb');
    const f = await http().post(`/api/v1/follows/${b.username}`).set(auth(a.token));
    expect(f.status).toBe(201);
    expect((await http().post(`/api/v1/follows/${b.username}`).set(auth(a.token))).status).toBe(409);
    expect((await http().post(`/api/v1/follows/${a.username}`).set(auth(a.token))).status).toBe(400);
    const profile = await http().get(`/api/v1/users/${b.username}`).set(auth(a.token));
    expect(profile.body.data).toMatchObject({ followerCount: 1, isFollowing: true });
    const notes = await http().get('/api/v1/notifications').set(auth(b.token));
    expect(notes.body.data[0].type).toBe('NEW_FOLLOWER');
    expect(notes.body.meta.unread).toBe(1);
    await http().post('/api/v1/notifications/read').set(auth(b.token)).send({});
    expect((await http().get('/api/v1/notifications/unread-count').set(auth(b.token))).body.data.unread).toBe(0);
    const followers = await http().get(`/api/v1/users/${b.username}/followers`);
    expect(followers.body.data[0].username).toBe(a.username);
    expect((await http().delete(`/api/v1/follows/${b.username}`).set(auth(a.token))).status).toBe(200);
    expect((await http().get(`/api/v1/users/${b.username}`)).body.data.followerCount).toBe(0);
  });
});

describe('profile privacy (enforced by the API)', () => {
  it('hides a private profile from everyone but the owner and admins', async () => {
    const stranger = await newUser('stranger');
    for (const path of ['/library', '/activity', '/favorites', '/lists', '/reviews', '/followers']) {
      const r = await http().get(`/api/v1/users/riley${path}`).set(auth(stranger.token));
      expect(r.status, path).toBe(403);
    }
    const p = await http().get('/api/v1/users/riley').set(auth(stranger.token));
    expect(p.body.data).toMatchObject({ canViewProfile: false, canViewLibrary: false, stats: null, bio: '' });
    const riley = await login('riley');
    expect((await http().get('/api/v1/users/riley/library').set(auth(riley.token))).status).toBe(200);
    const admin = await login('admin', 'NexusAdmin123');
    expect((await http().get('/api/v1/users/riley/library').set(auth(admin.token))).status).toBe(200);
    // Riley's review is invisible on the title page to others.
    const ns = await mediaId('Night Signal');
    const reviews = await http().get(`/api/v1/media/${ns}/reviews`).set(auth(stranger.token));
    expect(reviews.body.data.map((r: { author: { username: string } }) => r.author.username)).not.toContain('riley');
  });

  it('limits followers-only activity and library to followers', async () => {
    const stranger = await newUser('nf');
    expect((await http().get('/api/v1/users/jordan/activity').set(auth(stranger.token))).status).toBe(403);
    expect((await http().get('/api/v1/users/jordan/library')).status).toBe(403);
    const alex = await login('alex'); // alex follows jordan
    expect((await http().get('/api/v1/users/jordan/activity').set(auth(alex.token))).status).toBe(200);
    expect((await http().get('/api/v1/users/jordan/library').set(auth(alex.token))).status).toBe(200);
  });

  it('keeps private libraries private even on public profiles', async () => {
    const res = await http().get('/api/v1/users/casey/library');
    expect(res.status).toBe(403);
    expect((await http().get('/api/v1/users/casey')).body.data.canViewProfile).toBe(true);
  });

  it('never shows private lists to other users', async () => {
    const own = await login('jordan');
    const mine = await http().get('/api/v1/lists/mine').set(auth(own.token));
    const privateList = mine.body.data.find((l: { visibility: string }) => l.visibility === 'PRIVATE');
    const alex = await login('alex');
    expect((await http().get(`/api/v1/lists/${privateList.id}`).set(auth(alex.token))).status).toBe(404);
    expect((await http().get(`/api/v1/lists/${privateList.id}`).set(auth(own.token))).status).toBe(200);
  });
});

describe('reviews, likes and comments', () => {
  it('creates a review with a rating, prevents duplicates, and records activity', async () => {
    const u = await newUser('reviewer');
    const id = await mediaId('Glasshouse');
    const r = await http().post('/api/v1/reviews').set(auth(u.token)).send({ mediaId: id, title: 'Tense', body: 'A genuinely unsettling chamber piece.', score: 8 });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ title: 'Tense', score: 8, likeCount: 0 });
    expect((await http().post('/api/v1/reviews').set(auth(u.token)).send({ mediaId: id, body: 'Another review attempt here.' })).status).toBe(409);
    expect((await http().post('/api/v1/reviews').set(auth(u.token)).send({ mediaId: id, body: 'short' })).status).toBe(400);
    const list = await http().get(`/api/v1/media/${id}/reviews`);
    expect(list.body.data.map((x: { id: string }) => x.id)).toContain(r.body.data.id);
    const act = await http().get(`/api/v1/users/${u.username}/activity`);
    expect(act.body.data.map((a: { type: string }) => a.type)).toEqual(expect.arrayContaining(['REVIEWED', 'RATED']));
  });

  it('likes once, comments, and notifies the author', async () => {
    const author = await newUser('author');
    const fan = await newUser('fan');
    const id = await mediaId('Starlight Diner');
    const r = await http().post('/api/v1/reviews').set(auth(author.token)).send({ mediaId: id, body: 'Pure comfort, a perfect summer movie.' });
    expect((await http().post(`/api/v1/reviews/${r.body.data.id}/like`).set(auth(fan.token))).status).toBe(201);
    expect((await http().post(`/api/v1/reviews/${r.body.data.id}/like`).set(auth(fan.token))).status).toBe(409);
    const c = await http().post(`/api/v1/reviews/${r.body.data.id}/comments`).set(auth(fan.token)).send({ body: 'Agreed!' });
    expect(c.status).toBe(201);
    const review = await http().get(`/api/v1/reviews/${r.body.data.id}`).set(auth(fan.token));
    expect(review.body.data).toMatchObject({ likeCount: 1, commentCount: 1, likedByMe: true });
    const notes = await http().get('/api/v1/notifications').set(auth(author.token));
    expect(notes.body.data.map((n: { type: string }) => n.type)).toEqual(expect.arrayContaining(['REVIEW_LIKE', 'REVIEW_COMMENT']));
    // Comment author cannot delete someone else's review
    expect((await http().delete(`/api/v1/reviews/${r.body.data.id}`).set(auth(fan.token))).status).toBe(403);
  });
});

describe('social feed generation', () => {
  it('shows followed users’ real activity and excludes others', async () => {
    const viewer = await newUser('feedviewer');
    const followed = await newUser('feedstar');
    const other = await newUser('feedother');
    await http().post(`/api/v1/follows/${followed.username}`).set(auth(viewer.token));
    const id = await mediaId('Velvet Static');
    await http().put('/api/v1/progress').set(auth(followed.token)).send({ mediaId: id, positionSeconds: 600, durationSeconds: 6000 });
    await http().put(`/api/v1/media/${id}/rating`).set(auth(other.token)).send({ score: 3 });
    const feed = await http().get('/api/v1/activity').set(auth(viewer.token)).query({ scope: 'following' });
    const users = feed.body.data.map((a: { user: { username: string } }) => a.user.username);
    expect(users).toContain(followed.username);
    expect(users).not.toContain(other.username);
    const started = feed.body.data.find((a: { user: { username: string }; type: string }) => a.user.username === followed.username);
    expect(started).toMatchObject({ type: 'STARTED_WATCHING', media: { id } });
  });

  it('respects activity privacy and blocks in feeds', async () => {
    const viewer = await newUser('blocker');
    const target = await newUser('blocked');
    await http().post(`/api/v1/follows/${target.username}`).set(auth(viewer.token));
    await http().put(`/api/v1/media/${await mediaId('Fieldnotes')}/rating`).set(auth(target.token)).send({ score: 7 });
    let feed = await http().get('/api/v1/activity').set(auth(viewer.token));
    expect(feed.body.data.some((a: { user: { username: string } }) => a.user.username === target.username)).toBe(true);
    await http().patch('/api/v1/users/me').set(auth(target.token)).send({ activityVisibility: 'PRIVATE' });
    feed = await http().get('/api/v1/activity').set(auth(viewer.token));
    expect(feed.body.data.some((a: { user: { username: string } }) => a.user.username === target.username)).toBe(false);
    await http().patch('/api/v1/users/me').set(auth(target.token)).send({ activityVisibility: 'PUBLIC' });
    await http().post(`/api/v1/users/${target.username}/block`).set(auth(viewer.token));
    feed = await http().get('/api/v1/activity').set(auth(viewer.token)).query({ scope: 'global' });
    expect(feed.body.data.some((a: { user: { username: string } }) => a.user.username === target.username)).toBe(false);
    // Blocking removes the follow and prevents re-following from the blocked side.
    expect((await http().post(`/api/v1/follows/${viewer.username}`).set(auth(target.token))).status).toBe(403);
  });
});

describe('reports', () => {
  it('lets users report content once and admins resolve it', async () => {
    const u = await newUser('reporter');
    const reviews = await http().get('/api/v1/reviews');
    const target = reviews.body.data[0].id;
    const r = await http().post('/api/v1/reports').set(auth(u.token)).send({ targetType: 'REVIEW', targetId: target, reason: 'Spam' });
    expect(r.status).toBe(201);
    expect((await http().post('/api/v1/reports').set(auth(u.token)).send({ targetType: 'REVIEW', targetId: target, reason: 'Spam' })).status).toBe(409);
    const admin = await login('admin', 'NexusAdmin123');
    const res = await http().patch(`/api/v1/admin/reports/${r.body.data.id}`).set(auth(admin.token)).send({ status: 'RESOLVED', hideContent: true });
    expect(res.status).toBe(200);
    expect((await http().get(`/api/v1/reviews/${target}`)).status).toBe(404);
  });
});
