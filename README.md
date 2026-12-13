# Just Side Watching

**Just Side Watching** is a self-hostable social streaming platform: a catalog of movies, TV and anime (like Letterboxd/AniList), a personal library and watch tracker, a social network with reviews and activity feeds, and a streaming engine that plays media you are authorized to stream (like Plex) from local files, allow-listed HTTP servers or approved torrents.

> **Demo content.** Every title in the seeded catalog is fictional, and every playable file is generated locally by FFmpeg and released under CC0. Just Side Watching ships no third-party media, indexes, scrapers or DRM circumvention. Operators decide what to add, and they are responsible for having the rights to it.

---

## Contents

- [Features](#features)
- [Quick start (Docker)](#quick-start-docker)
- [Demo accounts](#demo-accounts)
- [Running locally without Docker](#running-locally-without-docker)
- [Configuration](#configuration)
- [Media providers](#media-providers)
- [Add-on providers (Stremio protocol)](#add-on-providers-stremio-protocol)
- [Metadata providers (TMDB / AniList)](#metadata-providers-tmdb--anilist)
- [Architecture](#architecture)
- [Testing](#testing)
- [Known limitations](#known-limitations)
- [Repository layout](#repository-layout)

## Features

**Catalog and discovery**
- Movies, TV series, anime series and anime films, with seasons, episodes, specials and upcoming releases
- Normalized PostgreSQL storage, with deduplication across TMDB and AniList (provider IDs, IMDB/MAL cross-references, then normalized title + year)
- Global search across titles and people, with debounced suggestions, typo-tolerant matching (`pg_trgm`) and original/alternative-title matching
- Discover page that combines type, genre, year range, minimum rating, language, “playable now” and sort filters, all kept in the URL so views can be shared
- Personalized homepage: hero carousel, Continue Watching, trending rows, Popular This Week, Recently Added, New Episodes, Recommended For You (deterministic, no AI), Popular Among Friends and My Watchlist

**Add-on providers (Stremio add-on protocol)**
- Install administrator-approved providers by manifest URL. Each can be enabled or disabled, ordered, configured, given its own permissions and stream-host allow-list, health-checked, and given encrypted credentials
- Catalogs, metadata, streams and subtitles from several providers at once, so the app doesn't depend on any single index or service
- **Explore providers**: browse and search provider catalogs (movies, series, seasonal anime, upcoming, international) whether or not a stream exists. Titles are imported on demand
- IMDb, TMDB, Kitsu, AniList/MAL, internal and add-on-specific IDs are mapped across providers. Original-language and alternative titles, specials/OVAs and episode mapping are supported
- Sources are de-duplicated across providers and show their characteristics (resolution, audio and subtitle languages, sub/dub, size, availability), plus per-provider diagnostics
- Bundled CC0 demo providers demonstrate the whole flow with no paid service. See [documentation/PROVIDERS.md](documentation/PROVIDERS.md)

**Streaming**
- A `MediaSourceProvider` interface with four implementations: **Local**, **HTTP**, **remote HLS** (proxied) and **Torrent** (WebTorrent)
- HTTP byte-range streaming (`206 Partial Content`), so seeking works
- ffprobe-based playback plans: browser-compatible files are served directly, and anything else is remuxed or transcoded to HLS with FFmpeg
- Torrents: file selection, progressive download, piece prioritization driven by range reads, live peers/speed/buffer status, cancellation, temp-file cleanup, size and storage caps, and no seeding
- Session quotas (global and per user), idle expiry and cache cleanup
- Video.js player: resume, subtitles (WebVTT), audio-track menu, speed, source/quality switching, keyboard shortcuts, next/previous episode and autoplay with a countdown. Progress is saved every 10 seconds, on pause and on exit, and a title counts as complete at 90%.

**Personal library**
- Plan to Watch, Watching, Completed, On Hold and Dropped; watchlist; favorites; 1–10 ratings; rewatch tracking; start and completion dates
- Per-episode progress, viewing history, custom public/private lists with descriptions
- Statistics: titles watched, completions by type, episodes, watch time, favorite genres, average rating

**Social**
- Follow and unfollow (no duplicates, no self-follows), follower and following lists, public profiles with Overview / Library / Lists / Reviews / Activity tabs
- Reviews with spoiler flags, likes (once per user), comments, blocking and reporting
- Activity feed: started, completed, rated, reviewed, created a public list, added to a public list
- Privacy settings for profile, activity and library (public / followers / private), **enforced by the API**
- Persistent notifications (new followers, likes, comments, new episodes) with unread counts, polled every 30 seconds

**Administration**
- Users (search, disable, promote), media records (search, edit, delete), metadata sync jobs, approved sources (search the media folder or a catalog, then validate and add), live streaming sessions (inspect and stop), storage usage and cleanup, reports, review/comment moderation, and health checks

**API**
- Versioned REST under `/api/v1`, consistent `{ data, meta }` / `{ error }` envelopes, Zod validation, centralized errors
- Interactive Swagger UI at **`/api/docs`** (raw OpenAPI at `/api/v1/openapi.json`)

## Quick start (Docker)

Requirements: Docker 24+ with Compose v2.

```bash
git clone <your-fork-url> Just Side Watching && cd Just Side Watching
cp .env.example .env          # optional — compose has development defaults
docker compose up --build
```

Then open **http://localhost:8080**.

What starts:

| Service | Purpose |
|---|---|
| `postgres` | PostgreSQL 16 with a persistent `pgdata` volume and a health check |
| `demo-media` | Generates the CC0 demo clips (about 1–3 minutes the first time), serves them over HTTP for the HTTP-provider demo, and runs a private BitTorrent tracker + seeder for the torrent demo |
| `api` | Runs migrations, seeds the demo data on first start, then serves the API on port 4000 inside the network. Has a health check. |
| `web` | nginx serving the built SPA on `:8080` and proxying `/api` (with buffering off, for streaming) |

Volumes: `pgdata` (database), `media` (library and demo media), `cache` (torrent data and HLS segments).

> The first start runs the media generator. Playable titles return “source unavailable” until `demo-media` reports healthy (`docker compose ps`).

**Production:** set strong `JWT_*` secrets and `POSTGRES_PASSWORD`, set `COOKIE_SECURE=true` behind HTTPS, set `CORS_ORIGINS` to your domain, set `SEED_DEMO=false`, and read [SECURITY.md](SECURITY.md).

## Demo accounts

| Username | Password | Notes |
|---|---|---|
| `admin` | `Just Side WatchingAdmin123` | Administrator; open **/admin** |
| `alex` | `Just Side WatchingDemo123` | Public profile with lots of history, reviews and lists |
| `sam` | `Just Side WatchingDemo123` | Anime fan; follows alex and casey |
| `jordan` | `Just Side WatchingDemo123` | Activity and library visible to **followers only**; has a private list |
| `riley` | `Just Side WatchingDemo123` | **Private** profile (privacy demo) |
| `casey` | `Just Side WatchingDemo123` | Public profile, **private library** |

Things to try:
- **Direct MP4:** *Night Signal* (with English/Spanish subtitles)
- **HLS remux:** *Velvet Static* (MKV). It offers two sources, so you can test source/quality switching.
- **HLS transcode:** *Hollow Crown Protocol* (MPEG-4 AVI)
- **HTTP provider:** *Glasshouse*
- **Torrent provider:** *Last Train to Meridian*. The player shows live peers, speed and download percentage.
- **Series:** *District of Lights*, *Skybound Relay* (next/previous episode, autoplay countdown, specials)
- **Not playable (metadata only):** *Beneath the Ice Shelf*, *The Midnight Ledger*

## Running locally without Docker

Requirements: Node 20+ (22 recommended), pnpm 10, PostgreSQL 14+ with the `pg_trgm` extension available (it ships with the standard PostgreSQL packages), and FFmpeg/ffprobe on `PATH`.

```bash
pnpm install
cp .env.example .env                 # edit DATABASE_URL and the JWT secrets
pnpm db:generate                     # generate the Prisma client
pnpm db:migrate                      # prisma migrate deploy
#   (air-gapped? `pnpm db:migrate:offline` applies the same SQL without Prisma's engine download)
pnpm db:seed                         # demo catalog, users and social data
pnpm media:samples                   # generate CC0 demo clips into MEDIA_ROOT (≈1–2 min)

# In three terminals:
pnpm demo-media                      # HTTP sample server :8090 + tracker :8000 + demo seeder
pnpm dev:api                         # API on http://localhost:4000 (docs at /api/docs)
pnpm dev:web                         # Web on http://localhost:5173 (proxies /api)
```

`MEDIA_ROOT` and `STORAGE_DIR` are resolved relative to `apps/api`. The defaults are `apps/api/storage/media` and `apps/api/storage/cache`. `pnpm db:reset` wipes the database and reseeds it. It refuses to run when `NODE_ENV=production`.

## GitHub Pages (web app only)

The `docs/` folder holds a static build of the web app for GitHub Pages. In the repository settings, go to **Settings → Pages → Build and deployment**, set **Source: Deploy from a branch**, **Branch: `main`**, **Folder: `/docs`**, then save. The app is served at `https://<user>.github.io/JustSideWatching/`.

GitHub Pages only serves static files, so it can't run the API, database or streaming engine. Deploy the API somewhere reachable over HTTPS (for example with `docker compose` on a VPS, or a container host), then:

1. Set `apiUrl` in `apps/web/pages.config.json` to the API's public address, e.g. `https://jsw-api.example.com`.
2. On the API server, set `CORS_ORIGINS=https://<user>.github.io`, `COOKIE_SECURE=true` and `COOKIE_SAMESITE=none` (the site and API are on different domains).
3. Rebuild and commit: `pnpm pages:build && git add docs && git commit -m "Update Pages build" && git push`.

Until `apiUrl` points at a running API, the Pages site loads but shows a "Can't reach the server" banner. Browsers that block third-party cookies (Safari, and Chrome with that setting) won't keep you signed in across reloads when the API is on a different domain. Hosting the API under the same domain (a custom domain for both) avoids that.

## Configuration

Every variable is documented in [`.env.example`](.env.example). The most important:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ≥32 random characters each |
| `COOKIE_SECURE` | `true` when served over HTTPS |
| `CORS_ORIGINS` | Allowed browser origins |
| `MEDIA_ROOT` | Root for local sources; nothing outside it can be streamed |
| `STORAGE_DIR`, `STORAGE_LIMIT_MB`, `CACHE_RETENTION_HOURS` | Temp storage for torrents and HLS |
| `STREAM_MAX_CONCURRENT_SESSIONS`, `STREAM_MAX_SESSIONS_PER_USER`, `STREAM_IDLE_TIMEOUT_MINUTES` | Streaming quotas |
| `HTTP_SOURCE_ALLOWED_HOSTS`, `HTTP_SOURCE_ALLOW_PRIVATE_HOSTS` | SSRF allow-lists for HTTP sources (and private trackers) |
| `TORRENT_ENABLED`, `TORRENT_SEED_ENABLED`, `TORRENT_DHT_ENABLED`, `TORRENT_MAX_SIZE_MB` | Torrent provider policy |
| `SOURCE_CATALOG_FILE` | Optional JSON list of pre-approved sources that admins can search |
| `TMDB_API_KEY` / `TMDB_READ_TOKEN`, `ANILIST_ENABLED` | Metadata integrations |

## Media providers

Only **administrators** can create sources. Every source is validated by its provider when it is created and again every time playback starts. Clients only ever see a sanitized view (label, provider, quality, license, subtitle languages). Locators such as paths, URLs and magnets never leave the server.

- **Local:** `locator` is a path relative to `MEDIA_ROOT`, such as `movies/my-film.mkv`. Traversal (`..`, absolute paths, symlinks escaping the root) and non-video extensions are rejected. In the admin UI, *Add source → LOCAL* searches the folder.
- **HTTP:** `locator` is an `http(s)` URL whose host is in `HTTP_SOURCE_ALLOWED_HOSTS`. Every address it resolves to must be public, unless the host is also in `HTTP_SOURCE_ALLOW_PRIVATE_HOSTS`. DNS is re-checked when the connection is made, so a host can't rebind to a private address, and every redirect is validated again. The server must support byte ranges.
- **Torrent:** `locator` is a `magnet:` URI or `file:relative/path.torrent` under `MEDIA_ROOT`, and a license is required. Web-seed and exact-source URLs that fail the HTTP allow-list are removed, and private trackers are only used when allow-listed. Just Side Watching never uploads unless `TORRENT_SEED_ENABLED=true`. [`documentation/source-catalog.example.json`](documentation/source-catalog.example.json) lists the Blender Foundation's CC-BY open movies as examples of authorized torrents.

To add another provider, implement `MediaSourceProvider` (`apps/api/src/providers/types.ts`) and register it in `apps/api/src/stream/manager.ts`. See [ARCHITECTURE.md](ARCHITECTURE.md#adding-a-provider).

## Add-on providers (Stremio protocol)

Catalogs, metadata, streams and subtitles can also come from add-ons that implement the [Stremio add-on protocol](https://stremio.github.io/stremio-addon-sdk/protocol.html). Administrators install them under **Admin → Providers**. Installing one requires a licensing statement, new providers serve HTTP/HLS streams from public hosts (torrent is opt-in), and members can **report** a source for an administrator to review and block. No third-party provider is configured. The demo seed registers two CC0 demo providers served by the demo-media service (`/addon/manifest.json`, `/addon-mirror/manifest.json`).

Members browse provider catalogs under **Explore providers**, and search shows provider titles too. Opening a title imports it, and its details page and player then list every authorized source from every provider, de-duplicated and labelled with its characteristics. Titles without a source show **No authorized source**.

The full guide is [documentation/PROVIDERS.md](documentation/PROVIDERS.md). It covers the supported protocol surface, ID mapping, configuration (`PROVIDER_*` variables), the security model and licensing requirements.

## Metadata providers (TMDB / AniList)

Demo mode needs no credentials. To pull real metadata:

- **TMDB:** set `TMDB_API_KEY` (v3) or `TMDB_READ_TOKEN` (v4).
- **AniList:** set `ANILIST_ENABLED=true` (it is a public API).

Then go to **Admin → Media & sync** and run *Trending*, *Search & import* or *Single title by ID*. While credentials are present, a background job also syncs trending titles every `METADATA_SYNC_INTERVAL_MINUTES`. It never downloads the whole catalog. Responses are cached in PostgreSQL (`METADATA_CACHE_TTL_HOURS`). A failing integration marks the job **FAILED** with the error. Nothing silently falls back to fake data. Synced titles have no playable source until an administrator adds one.

## Architecture

```
apps/web        React 19 + Vite + Tailwind 4 + TanStack Query + React Router + Video.js
apps/api        Express 5 + Zod + Prisma 7 (pg driver adapter) + WebTorrent + FFmpeg
packages/shared Zod schemas, DTO types and helpers shared by web and API
packages/database Prisma schema, migrations, client and demo seed
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for request flows, the streaming pipeline, privacy enforcement and data model notes. API reference: [documentation/API.md](documentation/API.md) and Swagger at `/api/docs`.

## Testing

```bash
pnpm lint && pnpm typecheck
pnpm test:unit        # shared helpers + web components (Vitest, jsdom)
pnpm test:api         # API integration suite against a real PostgreSQL test DB (Just Side Watching_test)
pnpm test:e2e         # Playwright: register → search → watchlist → play → resume → follow → feed → review
```

The API suite resets `Just Side Watching_test` (override with `TEST_DATABASE_URL`) and generates small fixture clips with FFmpeg. It covers registration, login and refresh/CSRF, protected routes and roles, search and filters, watchlists, progress persistence and completion, follows, profile privacy, reviews/likes/comments, feed generation, source authorization (path traversal, SSRF), byte-range streaming, stream tokens, session cleanup and quotas, and real torrent streaming from an in-process tracker and seeder.

End-to-end tests start the API and web dev servers unless `E2E_BASE_URL` is set. To use an installed Chrome, set `PW_EXECUTABLE_PATH=/path/to/chrome`.

GitHub Actions (`.github/workflows/ci.yml`) runs lint, type checks, builds, unit and integration tests, Playwright and a Docker build.

## Known limitations

See [SECURITY.md](SECURITY.md) and [PROGRESS.md](PROGRESS.md) for the full list. In short:

- Notifications are polled every 30 seconds. There are no WebSockets.
- HLS output is a single rendition. “Quality selection” switches between configured source variants rather than adaptive bitrates.
- Seeking in an HLS stream only works within the segments transcoded so far (an event playlist). Torrent seeking waits for the requested pieces to download.
- Streaming sessions live in memory, so a multi-instance deployment needs sticky sessions or a shared session store.
- Audio-track selection is available for HLS sources with multiple audio renditions. Transcoded output keeps the first audio track.
- The recommendation engine is deterministic and rule-based, as the brief requires.
- Account recovery by email and email verification are not implemented, because there is no mail service.

## Repository layout

```
Just Side Watching/
├── apps/
│   ├── api/                 Express API (routes → controllers → services), providers, stream engine, workers
│   │   ├── src/{routes,controllers,services,middleware,providers,stream,workers,lib}
│   │   ├── test/            Vitest + Supertest integration tests
│   │   └── Dockerfile
│   └── web/                 React SPA (components, pages, hooks, services, layouts, styles)
│       └── Dockerfile
├── packages/
│   ├── shared/              Zod schemas, DTO types, constants
│   └── database/            prisma/schema.prisma, prisma/migrations, seed/, generated client
├── tests/e2e/               Playwright specs
├── docs/                    GitHub Pages build of the web app (generated by `pnpm pages:build`)
├── documentation/           API reference, source catalog example
├── docker/                  nginx config and API entrypoint
├── scripts/                 offline migration runner, DB reset
├── .github/workflows/ci.yml
├── docker-compose.yml
└── .env.example
```

## License

MIT. See [LICENSE](LICENSE). The generated demo media is CC0.
