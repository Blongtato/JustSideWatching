/**
 * Demo-mode seed. Creates a clearly labelled demo catalog, demo users and social activity.
 *
 *   pnpm db:seed            # seeds only when the database has no users
 *   pnpm db:seed --force    # wipes all application data and reseeds
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { Prisma } from '../src/generated/prisma/client.js';
import { prisma } from '../src/index.js';
import { DEMO_ADDON_LICENSE, demoAddonManifest } from '@nexus/shared';
import { EPISODE_TITLES, GENRES, TITLES, type DemoTitle } from './catalog.js';

const DEMO_PASSWORD = 'NexusDemo123';
const ADMIN_PASSWORD = 'NexusAdmin123';
const LICENSE = 'CC0 1.0 — Nexus generated demo media';
const HTTP_BASE = (process.env.DEMO_HTTP_BASE_URL ?? 'http://localhost:8090').replace(/\/$/, '');
const SUBS = [
  { lang: 'en', label: 'English', path: 'demo/subtitles/sample.en.vtt' },
  { lang: 'es', label: 'Español', path: 'demo/subtitles/sample.es.vtt' },
];

const now = Date.now();
const daysAgo = (d: number, h = 0) => new Date(now - d * 86_400_000 - h * 3_600_000);
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const art = (kind: string, seed: string, hue: number, title?: string) =>
  `/api/v1/art/${kind}/${seed}?hue=${hue}${title ? `&title=${encodeURIComponent(title)}` : ''}`;

function sourceFor(spec: number | 'http' | 'torrent' | 'mkv' | 'avi', subtitles: boolean) {
  const subs = subtitles ? SUBS : [];
  switch (spec) {
    case 'http':
      return { provider: 'HTTP' as const, label: 'Remote HTTP (demo server)', locator: `${HTTP_BASE}/demo/nexus-sample-04.mp4`, quality: '480p', subtitles: subs };
    case 'torrent':
      return { provider: 'TORRENT' as const, label: 'Torrent (CC0 demo swarm)', locator: 'file:demo/nexus-open-demo.torrent', filePath: 'nexus-open-demo.mp4', quality: '480p', subtitles: subs };
    case 'mkv':
      return { provider: 'LOCAL' as const, label: 'HD — Matroska (HLS remux)', locator: 'demo/nexus-sample-remux.mkv', quality: '720p', subtitles: subs };
    case 'avi':
      return { provider: 'LOCAL' as const, label: 'Legacy AVI (HLS transcode)', locator: 'demo/nexus-sample-transcode.avi', quality: '480p', subtitles: subs };
    default:
      return { provider: 'LOCAL' as const, label: 'Direct MP4', locator: `demo/nexus-sample-${String(spec).padStart(2, '0')}.mp4`, quality: '480p', subtitles: subs };
  }
}

async function wipe() {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

async function seedCatalog() {
  const genreIds = new Map<string, number>();
  for (const name of GENRES) {
    const g = await prisma.genre.create({ data: { slug: slugify(name), name } });
    genreIds.set(name, g.id);
  }
  const media = new Map<string, { id: string; t: DemoTitle; episodes: Array<{ id: string; season: number; number: number }> }>();
  let order = 0;
  for (const t of TITLES) {
    const releaseDate = new Date(Date.UTC(t.year, (t.month ?? 6) - 1, 12));
    const m = await prisma.media.create({
      data: {
        type: t.type, title: t.title, originalTitle: t.originalTitle ?? null, alternativeTitles: t.alt ?? [], synopsis: t.synopsis,
        posterUrl: art('poster', t.slug, t.hue, t.title), backdropUrl: art('backdrop', t.slug, t.hue), trailerUrl: null,
        releaseDate, releaseYear: t.year, runtimeMinutes: t.runtime || null, contentRating: t.contentRating,
        communityRating: t.rating, ratingCount: t.votes, popularity: t.popularity, originalLanguage: t.language, studios: t.studios,
        cast: t.cast.map(([name, character]) => ({ name, character, profileUrl: art('avatar', slugify(name), (t.hue + 90) % 360, name) })),
        status: t.status, isDemo: true,
        searchText: [...new Set([t.title, t.originalTitle, ...(t.alt ?? [])].filter(Boolean).map((s) => s!.toLowerCase()))].join(' | '),
        metadataSyncedAt: new Date(),
        // Stagger creation so "Recently Added" has a meaningful order.
        createdAt: daysAgo(60 - order++ * 1.5),
        genres: { create: t.genres.map((g) => ({ genreId: genreIds.get(g)! })) },
      },
    });
    const episodes: Array<{ id: string; season: number; number: number }> = [];
    if (t.seasons) {
      const seasonNumbers = Object.keys(t.seasons).map(Number).sort((a, b) => a - b);
      const regular = seasonNumbers.filter((n) => n > 0);
      const lastSeason = Math.max(...regular);
      let epTitle = 0;
      for (const sn of seasonNumbers) {
        const count = t.seasons[sn];
        const seasonStart = sn === 0 ? daysAgo(200) : new Date(Date.UTC(t.year + (sn - 1), (t.month ?? 1) - 1, 5));
        const season = await prisma.season.create({
          data: { mediaId: m.id, number: sn, title: sn === 0 ? 'Specials' : `Season ${sn}`, synopsis: sn === 0 ? `Bonus episodes and specials from ${t.title}.` : `Season ${sn} of ${t.title}.`, posterUrl: art('poster', `${t.slug}-s${sn}`, (t.hue + sn * 12) % 360, `${t.title} ${sn === 0 ? 'Specials' : `S${sn}`}`), airDate: seasonStart, episodeCount: count },
        });
        for (let e = 1; e <= count; e++) {
          let airDate = new Date(seasonStart.getTime() + (e - 1) * 7 * 86_400_000);
          // Make the latest season's newest episodes recent so they appear under "New Episodes".
          if (sn === lastSeason && t.latestEpisodeDaysAgo !== undefined) airDate = daysAgo(t.latestEpisodeDaysAgo + (count - e) * 7);
          const ep = await prisma.episode.create({
            data: {
              mediaId: m.id, seasonId: season.id, number: e, absoluteNumber: sn === 0 ? null : episodes.filter((x) => x.season > 0).length + 1,
              title: sn === 0 ? `Special: ${EPISODE_TITLES[(e + 7) % EPISODE_TITLES.length]}` : EPISODE_TITLES[epTitle++ % EPISODE_TITLES.length],
              synopsis: `Episode ${e} of ${t.title}${sn ? ` season ${sn}` : ' specials'}. A demo episode description for the Nexus sample catalog.`,
              thumbnailUrl: art('thumb', `${t.slug}-s${sn}e${e}`, (t.hue + e * 9) % 360), runtimeMinutes: t.runtime,
              airDate, isSpecial: sn === 0,
            },
          });
          episodes.push({ id: ep.id, season: sn, number: e });
        }
      }
      // Playable episodes: the first N of season 1 map to rotating sample clips.
      const s1 = episodes.filter((e) => e.season === 1).slice(0, t.playableEpisodes ?? 0);
      for (const [i, ep] of s1.entries()) {
        const src = sourceFor(((i + t.hue) % 8) + 1, !!t.subtitles);
        await prisma.mediaSource.create({ data: { mediaId: m.id, episodeId: ep.id, ...src, license: LICENSE, isDemo: true } });
      }
      const special = episodes.find((e) => e.season === 0);
      if (special && t.playableEpisodes) {
        await prisma.mediaSource.create({ data: { mediaId: m.id, episodeId: special.id, ...sourceFor(5, false), license: LICENSE, isDemo: true } });
      }
    }
    for (const spec of t.source ?? []) {
      await prisma.mediaSource.create({ data: { mediaId: m.id, ...sourceFor(spec, !!t.subtitles), license: LICENSE, isDemo: true } });
    }
    media.set(t.slug, { id: m.id, t, episodes });
  }
  return media;
}

type Catalog = Awaited<ReturnType<typeof seedCatalog>>;

async function seedUsers() {
  const demoHash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const adminHash = bcrypt.hashSync(ADMIN_PASSWORD, 10);
  const people = [
    { username: 'admin', email: 'admin@nexus.local', name: 'JSW Admin', role: 'ADMIN' as const, bio: 'Keeps the lights on. Demo administrator account.', hue: 260, vis: {} },
    { username: 'alex', email: 'alex@nexus.local', name: 'Alex Rivera', bio: 'Slow cinema, fast anime. Will rewatch Hollowmere every autumn.', hue: 265, vis: {}, genres: ['mystery', 'supernatural', 'drama'] },
    { username: 'sam', email: 'sam@nexus.local', name: 'Sam Okafor', bio: 'Anime first, questions later. Currently obsessed with gliders.', hue: 200, vis: {}, genres: ['animation', 'adventure'] },
    { username: 'jordan', email: 'jordan@nexus.local', name: 'Jordan Lee', bio: 'Crime dramas and comfort food shows. Activity visible to followers.', hue: 30, vis: { activityVisibility: 'FOLLOWERS', libraryVisibility: 'FOLLOWERS' }, genres: ['crime', 'comedy'] },
    { username: 'riley', email: 'riley@nexus.local', name: 'Riley Chen', bio: 'Private profile — demo of profile privacy.', hue: 330, vis: { profileVisibility: 'PRIVATE', activityVisibility: 'PRIVATE', libraryVisibility: 'PRIVATE' } },
    { username: 'casey', email: 'casey@nexus.local', name: 'Casey Morgan', bio: 'Mecha, music, and the occasional documentary. Library kept private.', hue: 140, vis: { libraryVisibility: 'PRIVATE' }, genres: ['mecha', 'music'] },
  ];
  const users = new Map<string, string>();
  for (const [i, p] of people.entries()) {
    const u = await prisma.user.create({
      data: {
        username: p.username, email: p.email, passwordHash: p.role === 'ADMIN' ? adminHash : demoHash, role: p.role ?? 'USER', isDemo: true,
        createdAt: daysAgo(120 - i * 10),
        profile: {
          create: {
            displayName: p.name, bio: p.bio, avatarUrl: art('avatar', p.username, p.hue, p.name), bannerUrl: art('banner', p.username, p.hue),
            preferredGenres: p.genres ?? [], ...(p.vis as object),
          },
        },
      },
    });
    users.set(p.username, u.id);
  }
  return users;
}

async function seedSocial(cat: Catalog, users: Map<string, string>) {
  const U = (n: string) => users.get(n)!;
  const M = (s: string) => cat.get(s)!;
  const activity = (userId: string, type: Prisma.ActivityCreateManyInput['type'], mediaId: string | null, at: Date, data: Prisma.InputJsonValue = {}, extra: Partial<Prisma.ActivityCreateManyInput> = {}) =>
    prisma.activity.create({ data: { userId, type, mediaId, createdAt: at, data, ...extra } });

  // Follows (and follower notifications)
  const follows: Array<[string, string, number]> = [
    ['alex', 'sam', 40], ['sam', 'alex', 39], ['alex', 'jordan', 30], ['jordan', 'alex', 29], ['sam', 'casey', 20],
    ['casey', 'alex', 18], ['riley', 'alex', 12], ['jordan', 'sam', 8], ['casey', 'sam', 5],
  ];
  for (const [a, b, d] of follows) {
    await prisma.follow.create({ data: { followerId: U(a), followingId: U(b), createdAt: daysAgo(d) } });
    await prisma.notification.create({ data: { userId: U(b), actorId: U(a), type: 'NEW_FOLLOWER', createdAt: daysAgo(d), readAt: d > 10 ? daysAgo(d - 1) : null } });
  }

  // Watching / completed history, progress and library entries
  const watch = async (user: string, slug: string, opts: { completed?: boolean; daysAgo: number; episodes?: number; fraction?: number; watchlist?: boolean }) => {
    const m = M(slug);
    const series = m.t.type === 'TV' || m.t.type === 'ANIME_SERIES';
    const runtime = (m.t.runtime || 30) * 60;
    if (series) {
      const eps = m.episodes.filter((e) => e.season > 0).slice(0, opts.episodes ?? 1);
      for (const [i, ep] of eps.entries()) {
        const done = i < eps.length - 1 || !!opts.completed || (opts.fraction ?? 1) >= 0.9;
        const pos = done ? runtime : Math.round(runtime * (opts.fraction ?? 0.4));
        const at = daysAgo(opts.daysAgo + (eps.length - i) * 0.5);
        await prisma.watchProgress.create({ data: { userId: U(user), mediaId: m.id, episodeId: ep.id, scopeKey: ep.id, positionSeconds: pos, durationSeconds: runtime, completed: done, updatedAt: at, createdAt: at } });
        await prisma.watchHistory.create({ data: { userId: U(user), mediaId: m.id, episodeId: ep.id, watchedAt: at, secondsWatched: pos, completed: done } });
      }
    } else {
      const pos = opts.completed ? runtime : Math.round(runtime * (opts.fraction ?? 0.35));
      await prisma.watchProgress.create({ data: { userId: U(user), mediaId: m.id, scopeKey: 'MAIN', positionSeconds: pos, durationSeconds: runtime, completed: !!opts.completed, updatedAt: daysAgo(opts.daysAgo), createdAt: daysAgo(opts.daysAgo) } });
      await prisma.watchHistory.create({ data: { userId: U(user), mediaId: m.id, watchedAt: daysAgo(opts.daysAgo), secondsWatched: pos, completed: !!opts.completed } });
    }
    const status = opts.completed ? 'COMPLETED' : 'WATCHING';
    await prisma.libraryEntry.create({
      data: {
        userId: U(user), mediaId: m.id, status, startedAt: daysAgo(opts.daysAgo + 2), completedAt: opts.completed ? daysAgo(opts.daysAgo) : null,
        episodesWatched: series ? (opts.episodes ?? 1) - (opts.completed ? 0 : 1) : 0, onWatchlist: !!opts.watchlist, updatedAt: daysAgo(opts.daysAgo),
      },
    });
    await activity(U(user), 'STARTED_WATCHING', m.id, daysAgo(opts.daysAgo + 2));
    if (opts.completed) await activity(U(user), 'COMPLETED', m.id, daysAgo(opts.daysAgo));
  };

  await watch('alex', 'hollowmere', { completed: true, daysAgo: 25, episodes: 18 });
  await watch('alex', 'night-signal', { completed: true, daysAgo: 6 });
  await watch('alex', 'district-nine-lights', { daysAgo: 1, episodes: 3, fraction: 0.45 });
  await watch('alex', 'garden-at-the-end-of-summer', { completed: true, daysAgo: 14 });
  await watch('alex', 'paper-harbor', { daysAgo: 2, fraction: 0.3 });
  await watch('sam', 'skybound-relay', { daysAgo: 1, episodes: 4, fraction: 0.6 });
  await watch('sam', 'iron-lotus', { completed: true, daysAgo: 18, episodes: 12 });
  await watch('sam', 'iron-lotus-the-movie', { completed: true, daysAgo: 4 });
  await watch('sam', 'teatime-familiar', { daysAgo: 3, episodes: 2, fraction: 0.2 });
  await watch('jordan', 'district-nine-lights', { completed: false, daysAgo: 2, episodes: 6, fraction: 0.9 });
  await watch('jordan', 'the-long-table', { completed: true, daysAgo: 11, episodes: 16 });
  await watch('jordan', 'case-file-zero', { daysAgo: 5, episodes: 2, fraction: 0.5 });
  await watch('casey', 'iron-lotus', { completed: true, daysAgo: 40, episodes: 12 });
  await watch('casey', 'velvet-static', { completed: true, daysAgo: 7 });
  await watch('casey', 'wild-orchard', { completed: true, daysAgo: 9 });
  await watch('riley', 'night-signal', { completed: true, daysAgo: 3 });
  await watch('riley', 'hollowmere', { daysAgo: 4, episodes: 2, fraction: 0.5 });

  // Watchlists (plan to watch) and favorites
  const plan: Array<[string, string]> = [
    ['alex', 'saltwater-requiem'], ['alex', 'beneath-the-ice-shelf'], ['alex', 'skybound-relay'], ['alex', 'the-quiet-cartographer'],
    ['sam', 'paper-moon-express'], ['sam', 'courier-of-the-dunes'], ['sam', 'night-signal'], ['jordan', 'midnight-ledger'], ['jordan', 'glasshouse'],
    ['casey', 'baseline-rhythm'], ['casey', 'starfall-requiem'],
  ];
  for (const [u, s] of plan) {
    await prisma.libraryEntry.create({ data: { userId: U(u), mediaId: M(s).id, status: 'PLAN_TO_WATCH', onWatchlist: true, watchlistAddedAt: daysAgo(3) } });
  }
  await prisma.libraryEntry.create({ data: { userId: U('sam'), mediaId: M('ninth-gate-academy').id, status: 'DROPPED', startedAt: daysAgo(50) } });
  await prisma.libraryEntry.create({ data: { userId: U('jordan'), mediaId: M('borderline-fm').id, status: 'ON_HOLD', startedAt: daysAgo(35) } });
  const favs: Array<[string, string]> = [['alex', 'hollowmere'], ['alex', 'night-signal'], ['alex', 'garden-at-the-end-of-summer'], ['sam', 'iron-lotus'], ['sam', 'skybound-relay'], ['jordan', 'the-long-table'], ['casey', 'velvet-static'], ['casey', 'iron-lotus']];
  for (const [u, s] of favs) await prisma.favorite.create({ data: { userId: U(u), mediaId: M(s).id } });

  // Ratings
  const ratings: Array<[string, string, number, number]> = [
    ['alex', 'hollowmere', 10, 24], ['alex', 'night-signal', 8, 6], ['alex', 'garden-at-the-end-of-summer', 9, 14], ['sam', 'iron-lotus', 9, 18],
    ['sam', 'iron-lotus-the-movie', 7, 4], ['jordan', 'the-long-table', 9, 11], ['casey', 'velvet-static', 8, 7], ['casey', 'wild-orchard', 9, 9],
    ['casey', 'iron-lotus', 8, 40], ['riley', 'night-signal', 7, 3],
  ];
  for (const [u, s, score, d] of ratings) {
    await prisma.rating.create({ data: { userId: U(u), mediaId: M(s).id, score, createdAt: daysAgo(d) } });
    await activity(U(u), 'RATED', M(s).id, daysAgo(d, -1), { score, title: M(s).t.title });
  }

  // Reviews, likes and comments
  const reviews: Array<{ u: string; s: string; title: string; body: string; d: number; spoilers?: boolean }> = [
    { u: 'alex', s: 'hollowmere', title: 'The best letters you will ever be scared of', body: 'Hollowmere earns every one of its slow-burn minutes. The sound design around the drained reservoir is extraordinary, and the final season lands its mystery without over-explaining it.', d: 23 },
    { u: 'alex', s: 'night-signal', title: 'Tight, clever, a little too neat', body: 'A brilliant single-location premise that mostly sustains itself. The last act ties things up a bit too tidily, but the radio booth scenes are some of the tensest I have seen this year.', d: 6 },
    { u: 'sam', s: 'iron-lotus', title: 'Farm mechs, but make it emotional', body: 'I came for tractors punching robots and left thinking about food security and found family. The animation in episode nine alone is worth the whole run.', d: 17 },
    { u: 'sam', s: 'iron-lotus-the-movie', title: 'Good, not essential', body: 'The storm sequences look incredible on a big screen, but the movie mostly retreads the series finale. Watch it for Shiori, skip it if you need new ideas.', d: 4 },
    { u: 'jordan', s: 'the-long-table', title: 'Comfort television done right', body: 'Warm, funny and surprisingly sharp about family businesses. Big Sal versus the sourdough starter should win awards.', d: 10 },
    { u: 'casey', s: 'velvet-static', title: 'A love letter to analog synths', body: 'Ignore the predictable reunion plot; the music is the story here. The final concert is staged like a real gig and I grinned the entire time.', d: 7 },
    { u: 'casey', s: 'wild-orchard', title: 'Quietly stunning', body: 'There is a sequence with a hedgehog in the first frost that made me hold my breath. Perfect background viewing that keeps pulling you back in.', d: 9 },
    { u: 'riley', s: 'night-signal', title: 'Private review', body: 'Riley has a private profile, so this review should only be visible to Riley and administrators.', d: 3 },
  ];
  const reviewIds = new Map<string, string>();
  for (const r of reviews) {
    const rev = await prisma.review.create({ data: { userId: U(r.u), mediaId: M(r.s).id, title: r.title, body: r.body, containsSpoilers: !!r.spoilers, createdAt: daysAgo(r.d), updatedAt: daysAgo(r.d) } });
    reviewIds.set(`${r.u}:${r.s}`, rev.id);
    await activity(U(r.u), 'REVIEWED', M(r.s).id, daysAgo(r.d), { reviewTitle: r.title, excerpt: r.body.slice(0, 200) }, { reviewId: rev.id });
  }
  const likes: Array<[string, string]> = [['sam', 'alex:hollowmere'], ['jordan', 'alex:hollowmere'], ['casey', 'alex:hollowmere'], ['alex', 'sam:iron-lotus'], ['casey', 'sam:iron-lotus'], ['alex', 'jordan:the-long-table'], ['sam', 'casey:velvet-static'], ['alex', 'casey:wild-orchard']];
  for (const [u, key] of likes) {
    const reviewId = reviewIds.get(key)!;
    const owner = key.split(':')[0];
    await prisma.reviewLike.create({ data: { userId: U(u), reviewId } });
    await prisma.review.update({ where: { id: reviewId }, data: { likeCount: { increment: 1 } } });
    await prisma.notification.create({ data: { userId: U(owner), actorId: U(u), type: 'REVIEW_LIKE', reviewId, mediaId: M(key.split(':')[1]).id, data: { mediaTitle: M(key.split(':')[1]).t.title }, createdAt: daysAgo(2) } });
  }
  const comments: Array<[string, string, string]> = [
    ['sam', 'alex:hollowmere', 'Season two episode four still lives in my head rent-free.'],
    ['jordan', 'alex:hollowmere', 'Okay, you finally convinced me. Starting it this weekend.'],
    ['alex', 'sam:iron-lotus', '"Tractors punching robots" is the best pitch I have ever heard.'],
    ['casey', 'sam:iron-lotus', 'Episode nine! The sakuga! Agreed completely.'],
    ['alex', 'casey:velvet-static', 'Adding this to my weekend list.'],
  ];
  for (const [i, [u, key, body]] of comments.entries()) {
    const reviewId = reviewIds.get(key)!;
    const owner = key.split(':')[0];
    await prisma.comment.create({ data: { reviewId, userId: U(u), body, createdAt: daysAgo(5 - i * 0.5) } });
    await prisma.review.update({ where: { id: reviewId }, data: { commentCount: { increment: 1 } } });
    await prisma.notification.create({ data: { userId: U(owner), actorId: U(u), type: 'REVIEW_COMMENT', reviewId, mediaId: M(key.split(':')[1]).id, data: { mediaTitle: M(key.split(':')[1]).t.title, excerpt: body }, createdAt: daysAgo(5 - i * 0.5) } });
  }

  // Custom lists
  const lists: Array<{ u: string; title: string; description: string; visibility: 'PUBLIC' | 'PRIVATE'; items: string[]; d: number }> = [
    { u: 'alex', title: 'Rainy Sunday Picks', description: 'Atmospheric, slow, best with tea and the lights off.', visibility: 'PUBLIC', items: ['hollowmere', 'paper-harbor', 'garden-at-the-end-of-summer', 'saltwater-requiem', 'last-train-to-meridian'], d: 15 },
    { u: 'sam', title: 'Anime Starter Pack', description: 'Where I send friends who say they "don\'t really watch anime".', visibility: 'PUBLIC', items: ['skybound-relay', 'teatime-familiar', 'garden-at-the-end-of-summer', 'iron-lotus', 'paper-moon-express'], d: 10 },
    { u: 'casey', title: 'Mecha Essentials', description: 'Big robots, bigger feelings.', visibility: 'PUBLIC', items: ['iron-lotus', 'iron-lotus-the-movie'], d: 6 },
    { u: 'jordan', title: 'Secret Guilty Pleasures', description: 'Private list — only Jordan can see this.', visibility: 'PRIVATE', items: ['starlight-diner', 'orbit-kitchen'], d: 4 },
  ];
  for (const l of lists) {
    const list = await prisma.customList.create({ data: { userId: U(l.u), title: l.title, description: l.description, visibility: l.visibility, createdAt: daysAgo(l.d), updatedAt: daysAgo(l.d - 1) } });
    for (const [i, s] of l.items.entries()) await prisma.customListEntry.create({ data: { listId: list.id, mediaId: M(s).id, position: i, addedAt: daysAgo(l.d - i * 0.2) } });
    if (l.visibility === 'PUBLIC') {
      await activity(U(l.u), 'CREATED_LIST', null, daysAgo(l.d), { listTitle: l.title }, { listId: list.id });
      await activity(U(l.u), 'ADDED_TO_LIST', M(l.items[l.items.length - 1]).id, daysAgo(l.d - 1), { listTitle: l.title }, { listId: list.id });
    }
  }

  // New-episode notifications for people watching airing shows
  const dl = M('district-nine-lights');
  const latest = dl.episodes.filter((e) => e.season === 2).at(-1)!;
  for (const u of ['alex', 'jordan']) {
    await prisma.notification.create({ data: { userId: U(u), type: 'NEW_EPISODE', mediaId: dl.id, data: { mediaTitle: dl.t.title, season: 2, episode: latest.number, episodeTitle: 'Season finale', episodeId: latest.id }, createdAt: daysAgo(3) } });
  }
  const sr = M('skybound-relay');
  const srLatest = sr.episodes.filter((e) => e.season === 2).at(-1)!;
  await prisma.notification.create({ data: { userId: U('sam'), type: 'NEW_EPISODE', mediaId: sr.id, data: { mediaTitle: sr.t.title, season: 2, episode: srLatest.number, episodeTitle: 'New episode', episodeId: srLatest.id }, createdAt: daysAgo(2) } });

  // A sample open report for the moderation queue
  await prisma.report.create({ data: { reporterId: U('jordan'), targetType: 'REVIEW', targetId: reviewIds.get('sam:iron-lotus-the-movie')!, reason: 'Spoilers', details: 'Demo report: mentions the series finale without a spoiler tag.' } });
}

/**
 * Registers the bundled CC0 demo add-ons (served by the demo-media service) as approved providers.
 * Their stream hosts are limited to the demo media server.
 */
async function seedProviders(adminId: string) {
  const host = new URL(HTTP_BASE).hostname;
  const variants = [
    { variant: 'main' as const, path: 'addon', priority: 10, kinds: ['HTTP', 'HLS', 'TORRENT'] },
    { variant: 'mirror' as const, path: 'addon-mirror', priority: 20, kinds: ['HTTP', 'HLS'] },
  ];
  for (const v of variants) {
    const m = demoAddonManifest(v.variant);
    const resources = [...new Set(m.resources.map((r) => (typeof r === 'string' ? r : String(r.name))))];
    await prisma.addonProvider.create({
      data: {
        addonId: m.id, name: m.name, description: m.description, version: m.version, manifestUrl: `${HTTP_BASE}/${v.path}/manifest.json`,
        manifest: m as unknown as Prisma.InputJsonValue, types: m.types, resources, idPrefixes: 'idPrefixes' in m ? (m.idPrefixes as string[]) : [],
        enabled: true, priority: v.priority, license: DEMO_ADDON_LICENSE, isDemo: true, installedById: adminId,
        settings: { timeoutMs: 8000, cacheMinutes: 60, streamCacheMinutes: 5, disabledCatalogs: [] },
        permissions: { catalog: true, meta: true, stream: true, subtitles: true, streamKinds: v.kinds, streamHosts: [host], adminOnly: false },
      },
    });
  }
}

const PROVIDER_MARKER = 'seed:demo-providers';

/**
 * Registers the demo providers once per database, also on databases seeded before providers
 * existed. A marker row ensures providers an administrator later removes are not re-added.
 */
async function ensureDemoProviders() {
  if (process.env.SEED_DEMO_PROVIDERS === 'false') return;
  if (await prisma.metadataCache.findUnique({ where: { key: PROVIDER_MARKER } })) return;
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } });
  if (!admin) return;
  if ((await prisma.addonProvider.count()) === 0) {
    await seedProviders(admin.id);
    console.log(`  ${await prisma.addonProvider.count()} demo add-on providers (${HTTP_BASE}/addon/manifest.json)`);
  }
  await prisma.metadataCache.create({ data: { key: PROVIDER_MARKER, payload: { at: new Date().toISOString() }, expiresAt: new Date('9999-12-31T00:00:00Z') } });
}

async function main() {
  const force = process.argv.includes('--force') || process.env.SEED_FORCE === 'true';
  const existing = await prisma.user.count();
  if (existing > 0 && !force) {
    console.log(`Database already has ${existing} users; skipping demo seed (use --force to wipe and reseed).`);
    await ensureDemoProviders();
    return;
  }
  if (force) await wipe();
  console.log('Seeding demo catalog…');
  const catalog = await seedCatalog();
  console.log(`  ${catalog.size} titles, ${await prisma.episode.count()} episodes, ${await prisma.mediaSource.count()} playable sources`);
  const users = await seedUsers();
  await seedSocial(catalog, users);
  await ensureDemoProviders();
  console.log(`  ${users.size} users, ${await prisma.activity.count()} activity events, ${await prisma.review.count()} reviews`);
  console.log(`Demo accounts: admin / ${ADMIN_PASSWORD}; alex, sam, jordan, riley, casey / ${DEMO_PASSWORD}`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
