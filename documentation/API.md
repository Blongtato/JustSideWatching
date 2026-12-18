# Nexus REST API (v1)

Base path: `/api/v1`. Interactive docs: **`/api/docs`** (Swagger UI). Machine-readable spec: `/api/v1/openapi.json`.

## Conventions

- **Success:** `{ "data": …, "meta"?: { page, pageSize, total, totalPages, hasMore } }`
- **Error:** `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details"?: [{ "path": "email", "message": "…" }] } }`
- **Status codes:** 200/201 success · 204 beacon · 400 validation · 401 unauthenticated · 403 forbidden or private · 404 not found · 409 conflict (duplicate follow, like, review or report; taken username) · 410 streaming session ended · 413 body too large · 415/422 unsupported or unavailable source · 429 rate limited or at streaming capacity · 503 provider not configured or unavailable
- **Auth:** `Authorization: Bearer <accessToken>`. Refresh with `POST /auth/refresh`, sending the `nexus_rt` cookie and an `X-CSRF-Token` header equal to the `nexus_csrf` cookie.
- **Pagination:** `?page=1&pageSize=24` (max 60)

## Endpoints

| Group | Method & path | Auth | Description |
|---|---|---|---|
| **auth** | `POST /auth/register` | – | Create an account, start a session |
| | `POST /auth/login` | – | `{ identifier, password }` (username or email) |
| | `POST /auth/refresh` | cookie + CSRF | Rotate the refresh token, get a new access token |
| | `POST /auth/logout` | cookie | Revoke the session |
| | `GET /auth/me` | user | Current user and preferences |
| | `POST /auth/password` | user | Change password (revokes other sessions) |
| | `DELETE /auth/account` | user | Delete the account (`{ password }`) |
| **media** | `GET /media` | optional | Catalog with `q, type, genre, yearFrom, yearTo, minRating, language, status, playable, sort` |
| | `GET /media/home` | optional | Hero, Continue Watching and personalized rows |
| | `GET /media/genres`, `GET /media/languages` | – | Filter options |
| | `GET /media/:id` | optional | Details, seasons, sanitized sources, member rating, `userState` |
| | `GET /media/:id/similar` | – | Similar titles |
| | `GET /media/:id/watch-options?country=US` | – | Licensed services that stream, rent or sell the title in a country (TMDB watch providers, data by JustWatch). `matched` is false when the title could not be identified on TMDB |
| | `GET /media/:id/friends` | user | People you follow who watched the title (privacy-aware) |
| | `GET /media/:id/reviews` | optional | Reviews (`sort=recent\|popular`) |
| | `PUT/DELETE /media/:id/rating` | user | Rate 1–10 |
| **search** | `GET /search` | optional | Titles and people (`scope=all\|media\|users` plus catalog filters) |
| | `GET /search/suggest?q=` | optional | Typeahead suggestions |
| | `GET /metadata/search?q=&type=movie\|tv\|anime&page=` | user | Live TMDB / AniList search with external IDs (`type` optional) |
| | `GET /metadata/details/:type/:id` | user | Live synopsis, seasons, episode count and release data by TMDB ID (movie, tv) or AniList ID (anime) |
| **seasons** | `GET /seasons/:id/episodes` | optional | Episodes with availability and your progress |
| **episodes** | `GET /episodes/:id` | optional | Episode, sources, previous/next |
| **sources** | `GET /sources?mediaId=&episodeId=` | – | Sanitized server-configured playback sources |
| | `GET /media/:id/sources?episodeId=&refresh=1` | optional | Resolve sources from server sources and every enabled add-on provider. Returns `{ sources, providers, providersConfigured }`; each source has resolution, languages, variant, size, availability, provider and `alsoFrom` (`refresh` requires sign-in) |
| **providers** | `GET /providers/catalogs` | – | Catalogs of enabled add-on providers |
| | `GET /providers/catalogs/:providerId?type=&catalogId=&search=&genre=&skip=` | – | Browse one catalog (titles include `localId` once imported) |
| | `GET /providers/search?q=` | – | Search all searchable provider catalogs |
| | `POST /providers/import` | user | `{ providerId, type, stremioId }`: import on demand and map IDs, returns `{ mediaId }` |
| **stream** | `POST /stream` | user | `{ sourceId }`: start a session; returns `playbackUrl`, `mode` and status |
| | `GET /stream/:id/status` | user | Live status: `status`, `progress`, `peers`, `downloadSpeed`, `bufferedSeconds`, `message` |
| | `DELETE /stream/:id` | user | Stop the session |
| | `GET /stream/:id/file?token=` | stream token | Byte-range media (206/416) |
| | `GET /stream/:id/hls/:file?token=` | stream token | HLS playlist and segments |
| | `GET /stream/:id/subtitles/:lang?token=` | stream token | WebVTT |
| **library** | `GET /library` | user | `status, type, watchlist, favorites, sort` |
| | `GET /library/stats` | user | Viewing statistics |
| | `GET/POST /library/watchlist`, `DELETE /library/watchlist/:mediaId` | user | Watchlist |
| | `PUT /library/:mediaId` | user | `{ status?, onWatchlist?, notes?, startedAt?, completedAt?, rewatch? }` |
| | `DELETE /library/:mediaId` | user | Remove from library |
| | `PUT/DELETE /library/:mediaId/favorite` | user | Favorite |
| **progress** | `PUT /progress` | user | `{ mediaId, episodeId?, positionSeconds, durationSeconds }`; complete at ≥90% |
| | `POST /progress/beacon` | user | Same, for `sendBeacon`-style payloads |
| | `GET /progress/continue` | user | Continue Watching (includes the next episode) |
| | `GET /progress/:mediaId` | user | Progress for a title, per episode |
| **history** | `GET /history`, `DELETE /history`, `DELETE /history/:id` | user | Viewing history |
| **users** | `GET /users?q=` | optional | Search people (private profiles only match an exact username) |
| | `PATCH /users/me` | user | Profile, privacy, playback preferences, preferred genres |
| | `GET /users/me/blocked` | user | Blocked users |
| | `GET /users/:username` | optional | Profile, counts and visibility flags (`canView*`) |
| | `GET /users/:username/{library,favorites,recent,activity,reviews,lists,followers,following}` | optional | Each enforces the relevant visibility (403 `PRIVATE_CONTENT`) |
| | `POST/DELETE /users/:username/block` | user | Block or unblock (blocking removes follows both ways) |
| **follows** | `POST/DELETE /follows/:username` | user | Follow or unfollow (409 duplicate, 400 self) |
| **reviews** | `GET /reviews` | optional | Recent community reviews |
| | `POST /reviews` | user | `{ mediaId, title?, body, containsSpoilers?, score? }` (one per title) |
| | `GET/PATCH/DELETE /reviews/:id` | mixed | Owner or admin can delete |
| | `POST/DELETE /reviews/:id/like` | user | Like once |
| | `GET/POST /reviews/:id/comments` | mixed | Comments |
| **comments** | `DELETE /comments/:id` | user | Comment author, review owner or admin |
| **lists** | `GET /lists/mine`, `POST /lists` | user | Your lists, create a list |
| | `GET /lists/:id` | optional | Private lists are visible to the owner only |
| | `PATCH/DELETE /lists/:id`, `POST /lists/:id/items`, `DELETE /lists/:id/items/:mediaId` | owner | Manage a list |
| **activity** | `GET /activity?scope=following\|global` | optional | Feed |
| **notifications** | `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/read` | user | Poll and mark as read |
| **reports** | `POST /reports` | user | `{ targetType: USER\|REVIEW\|COMMENT\|LIST, targetId, reason, details? }` |
| **admin** | `GET /admin/overview`, `GET /admin/health` | admin | Counters, storage, health |
| | `GET /admin/users`, `PATCH /admin/users/:id` | admin | Disable or enable accounts, change roles |
| | `GET /admin/media`, `PATCH/DELETE /admin/media/:id` | admin | Manage media records |
| | `POST /admin/sync`, `GET /admin/sync` | admin | Metadata sync jobs (`TMDB\|ANILIST`, `trending\|search\|item`) |
| | `GET /admin/providers`, `POST /admin/providers/preview`, `POST /admin/providers`, `PUT /admin/providers/order`, `PATCH/DELETE /admin/providers/:id`, `POST /admin/providers/:id/test` | admin | Add-on providers: preview a manifest, install (needs `license` + `acknowledgeAuthorization`), configure permissions, settings and write-only credentials, order, health test. See [PROVIDERS.md](PROVIDERS.md) |
| | `GET /admin/sources`, `GET /admin/sources/search`, `POST /admin/sources`, `PATCH/DELETE /admin/sources/:id`, `POST /admin/sources/:id/validate` | admin | Approved sources |
| | `GET /admin/streams`, `DELETE /admin/streams/:id` | admin | Live sessions |
| | `GET /admin/storage`, `POST /admin/storage/cleanup` | admin | Cache usage and cleanup |
| | `GET /admin/reports`, `PATCH /admin/reports/:id` | admin | Resolve or dismiss, optionally hiding the content |
| | `GET /admin/moderation`, `PATCH /admin/moderation/:kind/:id` | admin | Hide or restore reviews and comments |
| **health** | `GET /health` | – | Database, FFmpeg, storage, torrent and metadata checks |
| **art** | `GET /art/:kind/:seed` | – | Generated SVG artwork for demo content |
