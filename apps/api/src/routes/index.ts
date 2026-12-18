import express, { Router } from 'express';
import * as addons from '../controllers/addons.js';
import * as admin from '../controllers/admin.js';
import * as catalog from '../controllers/catalog.js';
import * as library from '../controllers/library.js';
import * as metadata from '../controllers/metadata.js';
import * as social from '../controllers/social.js';
import * as stream from '../controllers/stream.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/rateLimit.js';
import { authRouter } from './auth.js';

export const api = Router();

api.use('/auth', authRouter);
api.get('/health', admin.health);
api.get('/art/:kind/:seed', catalog.art);

// Media catalog
const media = Router();
media.get('/', catalog.list);
media.get('/home', catalog.home);
media.get('/genres', catalog.genres);
media.get('/languages', catalog.languages);
media.get('/:id', catalog.detail);
media.get('/:id/sources', addons.sources);
media.get('/:id/similar', catalog.similar);
media.get('/:id/watch-options', metadata.watchOptions);
media.get('/:id/friends', catalog.friends);
media.get('/:id/reviews', catalog.reviews);
media.put('/:id/rating', requireAuth, writeLimiter, catalog.rate);
media.delete('/:id/rating', requireAuth, catalog.unrate);
api.use('/media', media);

api.get('/search', catalog.search);
api.get('/search/suggest', catalog.suggest);
api.get('/seasons/:id/episodes', catalog.season);
api.get('/episodes/:id', catalog.episode);

// Add-on providers (Stremio add-on protocol): catalog discovery and on-demand import
const providerRoutes = Router();
providerRoutes.get('/catalogs', addons.catalogs);
providerRoutes.get('/catalogs/:providerId', addons.browse);
providerRoutes.get('/search', addons.search);
providerRoutes.post('/import', requireAuth, writeLimiter, addons.importTitle);
api.use('/providers', providerRoutes);

// Live TMDB / AniList lookups (signed-in only: they spend the server's API quota)
api.get('/metadata/search', requireAuth, metadata.search);
api.get('/metadata/details/:type/:id', requireAuth, metadata.details);

// Playback
api.get('/sources', stream.listSources);
const streamRouter = Router();
streamRouter.post('/', requireAuth, writeLimiter, stream.start);
streamRouter.get('/:id/status', requireAuth, stream.status);
streamRouter.delete('/:id', requireAuth, stream.stop);
streamRouter.get('/:id/file', stream.streamAuth, stream.file);
streamRouter.head('/:id/file', stream.streamAuth, stream.file);
streamRouter.get('/:id/hls/:file', stream.streamAuth, stream.hls);
streamRouter.get('/:id/subtitles/:lang', stream.streamAuth, stream.subtitles);
api.use('/stream', streamRouter);

// Personal library
const lib = Router();
lib.use(requireAuth);
lib.get('/', library.list);
lib.get('/stats', library.stats);
lib.get('/watchlist', library.watchlist);
lib.post('/watchlist', writeLimiter, library.addToWatchlist);
lib.delete('/watchlist/:mediaId', library.removeFromWatchlist);
lib.put('/:mediaId', writeLimiter, library.upsert);
lib.delete('/:mediaId', library.remove);
lib.put('/:mediaId/favorite', library.favorite);
lib.delete('/:mediaId/favorite', library.favorite);
api.use('/library', lib);

const progress = Router();
progress.use(requireAuth);
progress.get('/continue', library.continueWatching);
progress.get('/:mediaId', library.getProgress);
progress.put('/', library.saveProgress);
progress.post('/beacon', express.text({ type: '*/*', limit: '4kb' }), library.saveProgressBeacon);
api.use('/progress', progress);

const history = Router();
history.use(requireAuth);
history.get('/', library.history);
history.delete('/', library.clearHistory);
history.delete('/:id', library.deleteHistory);
api.use('/history', history);

// Users & social
const users = Router();
users.get('/', social.searchUsers);
users.patch('/me', requireAuth, social.updateMe);
users.get('/me/blocked', requireAuth, social.blocked);
users.get('/:username', social.profile);
users.get('/:username/library', library.listForUser);
users.get('/:username/favorites', social.userFavorites);
users.get('/:username/recent', social.userRecent);
users.get('/:username/activity', social.userActivity);
users.get('/:username/reviews', social.userReviews);
users.get('/:username/lists', social.userLists);
users.get('/:username/followers', social.followers);
users.get('/:username/following', social.following);
users.post('/:username/block', requireAuth, social.block);
users.delete('/:username/block', requireAuth, social.unblock);
api.use('/users', users);

const follows = Router();
follows.post('/:username', requireAuth, writeLimiter, social.follow);
follows.delete('/:username', requireAuth, social.unfollow);
api.use('/follows', follows);

const reviews = Router();
reviews.get('/', social.recentReviews);
reviews.post('/', requireAuth, writeLimiter, social.createReview);
reviews.get('/:id', social.getReview);
reviews.patch('/:id', requireAuth, social.updateReview);
reviews.delete('/:id', requireAuth, social.deleteReview);
reviews.post('/:id/like', requireAuth, social.likeReview);
reviews.delete('/:id/like', requireAuth, social.unlikeReview);
reviews.get('/:id/comments', social.comments);
reviews.post('/:id/comments', requireAuth, writeLimiter, social.addComment);
api.use('/reviews', reviews);

const comments = Router();
comments.delete('/:id', requireAuth, social.deleteComment);
api.use('/comments', comments);

const lists = Router();
lists.get('/mine', requireAuth, social.myLists);
lists.post('/', requireAuth, writeLimiter, social.createList);
lists.get('/:id', social.getList);
lists.patch('/:id', requireAuth, social.updateList);
lists.delete('/:id', requireAuth, social.deleteList);
lists.post('/:id/items', requireAuth, writeLimiter, social.addListItem);
lists.delete('/:id/items/:mediaId', requireAuth, social.removeListItem);
api.use('/lists', lists);

api.get('/activity', social.feed);
api.post('/reports', requireAuth, writeLimiter, social.report);

const notifications = Router();
notifications.use(requireAuth);
notifications.get('/', social.notifications);
notifications.get('/unread-count', social.unreadCount);
notifications.post('/read', social.markRead);
api.use('/notifications', notifications);

// Administration
const adm = Router();
adm.use(requireAdmin);
adm.get('/overview', admin.overview);
adm.get('/users', admin.users);
adm.patch('/users/:id', admin.updateUser);
adm.get('/media', admin.media);
adm.patch('/media/:id', admin.updateMedia);
adm.delete('/media/:id', admin.deleteMedia);
adm.post('/sync', admin.sync);
adm.get('/sync', admin.syncJobs);
adm.get('/sources', admin.sources);
adm.get('/sources/search', admin.searchProviderSources);
adm.post('/sources', admin.createSource);
adm.patch('/sources/:id', admin.updateSource);
adm.delete('/sources/:id', admin.deleteSource);
adm.post('/sources/:id/validate', admin.validateSource);
adm.get('/providers', addons.list);
adm.post('/providers/preview', addons.preview);
adm.post('/providers', addons.install);
adm.put('/providers/order', addons.reorder);
adm.patch('/providers/:id', addons.update);
adm.delete('/providers/:id', addons.remove);
adm.post('/providers/:id/test', addons.test);
adm.get('/streams', admin.streams);
adm.delete('/streams/:id', admin.stopStream);
adm.get('/storage', admin.storage);
adm.post('/storage/cleanup', admin.cleanup);
adm.get('/reports', admin.reports);
adm.patch('/reports/:id', admin.resolveReport);
adm.get('/moderation', admin.moderationQueue);
adm.patch('/moderation/:kind/:id', admin.moderate);
adm.get('/health', async (_req, res) => { res.json({ data: await admin.healthReport() }); });
api.use('/admin', adm);
