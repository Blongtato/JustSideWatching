# Nexus architecture

## Overview

```
┌──────────────┐  /api (proxy)  ┌──────────────────────────────────────────────┐
│  Web (SPA)   │ ─────────────▶ │ API (Express 5)                               │
│ React/Vite   │                │  routes → controllers → services → Prisma     │
│ Video.js     │ ◀── media ──── │  stream manager → providers (Local/HTTP/Torrent)│
└──────────────┘  ranges / HLS  │  FFmpeg (probe, HLS)   background scheduler   │
                                └───────────────┬──────────────────────────────┘
                                                │ pg driver adapter
                                         ┌──────▼──────┐     ┌─────────────────────┐
                                         │ PostgreSQL  │     │ demo-media (dev/demo)│
                                         │ + pg_trgm   │     │ HTTP, tracker, seeder│
                                         └─────────────┘     └─────────────────────┘
```

- **Monorepo** (pnpm workspaces). `@nexus/shared` holds the Zod request schemas and DTO types that the API validates with and the web app consumes. Contract changes therefore surface as type errors on both sides.
- **`@nexus/database`** holds the Prisma 7 schema, SQL migrations, the generated client (Rust-free query compiler plus the `pg` driver adapter) and the demo seed. Its `prisma` export is lazy, so environment files load before the connection string is read.

## API layering

| Layer | Responsibility |
|---|---|
| `routes/` | URL → controller mapping, per-route auth and rate limiting |
| `controllers/` | Parse and validate input with shared Zod schemas, call services, shape responses |
| `services/` | Business rules: auth, privacy, library and progress, social, recommendations, metadata sync |
| `providers/` | Playback backends implementing `MediaSourceProvider` |
| `stream/` | Session lifecycle, playback planning (ffprobe), HLS jobs, cleanup |
| `middleware/` | Authentication, role checks, rate limits, centralized error handling |
| `workers/` | Scheduler (cleanup, session pruning, metadata sync), sample generator, demo media service |

Responses always use `{ data, meta? }`, and errors use `{ error: { code, message, details? } }`. `ZodError` maps to 400 with field paths, `AppError` carries its own status and code, and Prisma `P2002`/`P2025` map to 409/404.

## Authentication

- **Access token:** a 15-minute JWT, held in memory by the SPA and sent as a `Bearer` header.
- **Refresh token:** 48 random bytes, stored **hashed** in `UserSession` and set as an `HttpOnly; SameSite=Strict` cookie scoped to `/api/v1/auth`. It is rotated on every refresh.
- **CSRF:** refreshing requires a double-submit token. The `nexus_csrf` cookie must match the `X-CSRF-Token` header, and its hash must match the session. Other endpoints authenticate only with the bearer header, which browsers never attach automatically.
- **Password change** revokes all other sessions. **Disabled accounts** are treated as anonymous, and their sessions are revoked.
- **Stream tokens:** `<video>` elements can't send headers, so media URLs carry a short-lived JWT scoped to *one* streaming session (`sid`). It is useless for any other session or endpoint.

## Privacy enforcement

`services/privacy.ts` is the single source of truth:

- `getRelationship(viewer, target)` works out self, admin, follows (both directions) and blocks (both directions).
- `canView(visibility, relationship)` applies the public / followers / private rules.
- `visibleToViewerWhere(viewer, field)` is a Prisma filter for multi-user queries (feeds, reviews, friends who watched).

Every endpoint that returns another user's profile, library, favorites, activity, lists, reviews or follow lists goes through these helpers. The UI only *reflects* the server's decisions (`canViewProfile`, `canViewLibrary`, `canViewActivity`).

## Catalog and search

- `Media` is the normalized record. `ExternalMediaId (provider, externalId)` is unique, which makes provider syncs idempotent.
- **Deduplication** (`services/metadata/sync.ts → findDuplicate`) runs in order: the same provider ID; a shared cross-reference (IMDB from TMDB, MAL from AniList); a matching normalized title, original title or alternative title with a release year within ±1 and a compatible type (anime vs. live action, series vs. film). On a match, the record gains the new external ID and alternative titles and fills any empty fields.
- **Search** uses a lower-cased `searchText` column (title, original and alternative titles) with a `pg_trgm` GIN index. Candidates come from `ILIKE`, `%` (similarity) and `<%` (word similarity). They are scored, then filtered and paginated with Prisma. Browsing without a query is plain indexed `findMany` with `skip/take` and `count`, so the catalog is never loaded into memory.
- **Metadata vs. playback:** `MediaSource` rows are separate from `Media`. A title is “playable” only when it has an enabled source, and both catalog filters and UI badges use this.
- **External APIs** go through `cached()` (the `MetadataCache` table, with a TTL). Sync jobs (`SyncJob`) run through an in-process queue with concurrency 1. The scheduler only enqueues *trending* syncs, and admins can enqueue search and single-item imports.

## Streaming pipeline

```
POST /stream {sourceId}
  └─ manager.startStream
       ├─ quotas (per-user: replace the oldest; global: 429)
       ├─ provider.validateAuthorization(source)          ← policy gate
       ├─ provider.startSession → {size, mime, fileName}
       ├─ ffprobe (local path, or first 16 MB of the provider stream)
       ├─ planPlayback → direct | hls(copy/transcode)
       └─ hls? → FFmpeg (input: local path or provider stream) → STORAGE_DIR/hls/<session>/
GET /stream/:id/file?token=…        → parseRange → provider.createReadStream(range) → 206
GET /stream/:id/hls/index.m3u8?token=… → playlist with the token appended to every segment
GET /stream/:id/status              → real provider stats (peers, speed, contiguous bytes)
```

- **Direct playback** is chosen for MP4/WebM/OGV containers with H.264/VP8/VP9/AV1 video and AAC/MP3/Opus/Vorbis audio. Otherwise the file goes to HLS: H.264 video and AAC/MP3 audio are copied (remux), and anything else is transcoded with `libx264 veryfast` and AAC.
- **Torrents (WebTorrent):** torrents start fully deselected, then only the chosen video file is selected. Range reads use the file's async iterator, which marks those pieces critical, so seeking pulls the needed pieces first. Status reports *contiguous bytes from the start of the file* and converts that into buffered seconds. A torrent shared by several sessions is reference-counted, and its data directory is deleted when the last session ends.
- **No seeding:** with `TORRENT_SEED_ENABLED=false`, torrents are added with `uploads: false`, and every peer wire is choked with `unchoke` neutralized.
- **Housekeeping (every minute):** expire idle sessions, delete orphaned HLS and torrent directories older than `CACHE_RETENTION_HOURS`, enforce `STORAGE_LIMIT_MB` by stopping the least recently used sessions, and mark DB rows for dead sessions as `EXPIRED`. On boot, every leftover session is marked expired and the cache is wiped.

### Adding a provider

1. Implement `MediaSourceProvider` (`apps/api/src/providers/types.ts`): `search`, `validateAuthorization`, `getMetadata`, `startSession`, `getStatus`, `createReadStream`, `stopSession` and, optionally, `shutdown`.
2. Add the enum value to `SourceProvider` in `schema.prisma` (with a migration) and to `SOURCE_PROVIDERS` in `@nexus/shared`.
3. Register it in `providers` in `apps/api/src/stream/manager.ts`.
4. Put all policy decisions in `validateAuthorization`. The manager calls it both when an admin creates the source and at every playback start.

## Add-on providers

Add-ons that speak the Stremio add-on protocol plug in *above* the playback providers:

```
Admin → AddonProvider (manifest, permissions, encrypted credentials, health, priority)
             │  catalog / meta / stream / subtitles  (services/addons/*, SSRF-guarded, cached)
             ▼
Explore & search ──import on demand──► Media / Season / Episode + ExternalMediaId / AddonMediaLink
Details & player ──/media/:id/sources──► resolution: classify → de-duplicate → MediaSource rows
             ▼
stream manager: authorizeAddonSource() → HTTP / HLS / TORRENT MediaSourceProvider → player
```

Add-on sources are ordinary `MediaSource` rows (with `addonProviderId`, `sourceKey`, `scopeKey` and
characteristics columns), so quotas, progress, history and cleanup are shared with server-configured
sources. Details are in [documentation/PROVIDERS.md](documentation/PROVIDERS.md).

## Progress, history and completion

`PUT /progress` (sent every 10 seconds, on pause, on page hide and when leaving the player, using `fetch(…, { keepalive: true })`):
- upserts `WatchProgress` keyed by `(user, media, scopeKey)`, where `scopeKey` is the episode ID or `MAIN`
- marks the item completed at ≥90% (completion is sticky)
- creates or extends a `WatchHistory` row per viewing session (2-hour gap)
- moves the library status to `WATCHING` and records `STARTED_WATCHING` the first time
- for films, sets `COMPLETED` and records `COMPLETED`; for series, recounts completed episodes and marks the series complete when every regular (non-special) episode is done

## Recommendations (deterministic)

`services/home.ts → recommendFor`: genre affinity is built from history (+1), library status (+2 completed, −2 dropped), favorites (+3), ratings ((score − 5.5) / 1.5) and declared preferred genres (+4). Each candidate is scored as `2 × affinity / √genres + 0.6 × communityRating + 2 × normalized popularity + 1.5 × friends' engagement`. Titles already completed, being watched or dropped are excluded. “Trending” blends catalog popularity with 7-day Nexus engagement.

## Data model highlights

27 application models (see `packages/database/prisma/schema.prisma`) plus `MetadataCache` and `SyncJob`. Notable constraints:
`Follow(followerId, followingId)` PK · `Block` PK · `ReviewLike(userId, reviewId)` PK · `Review(userId, mediaId)` unique · `LibraryEntry(userId, mediaId)` unique · `WatchProgress(userId, mediaId, scopeKey)` unique · `Report(reporterId, targetType, targetId)` unique · `ExternalMediaId(provider, externalId)` unique · `Season(mediaId, number)` / `Episode(seasonId, number)` unique.
Feed and browse queries are backed by composite indexes such as `Activity(userId, createdAt)`, `Media(type, popularity)` and `Notification(userId, readAt, createdAt)`.

## Frontend

- **Routing:** React Router. Heavy pages are lazy-loaded, and Video.js is split into its own chunk.
- **Data:** TanStack Query with infinite queries for the catalog and feeds. Cached copies are patched optimistically after library mutations.
- **Auth:** `AuthProvider` refreshes silently on load and every 12 minutes. API calls retry once after a 401 by refreshing (single-flight).
- **Accessibility:** a skip link; real buttons and links everywhere; ARIA for the carousel, tabs, comboboxes, radio groups and switches; focus-trapped modals; visible focus rings; reduced-motion support; keyboard shortcuts in the player (`?` lists them).
