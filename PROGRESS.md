# Progress

Last updated: 2026-12-12

## Status by phase

| Phase | Scope | Status |
|---|---|---|
| 1 | Monorepo, Prisma schema + migration, Docker, architecture | ✅ Done (Docker images written; see *Verification* below) |
| 2 | Authentication, sessions, profiles, roles | ✅ Done |
| 3 | Catalog, TMDB/AniList adapters, dedup, search, discovery | ✅ Done |
| 4 | Provider abstraction, Local/HTTP/Torrent, range streaming, FFmpeg HLS, player | ✅ Done |
| 5 | Library, statuses, progress, history, statistics | ✅ Done |
| 6 | Follows, blocks, reviews, likes, comments, lists, feed, notifications, reports | ✅ Done |
| 7 | Admin dashboard, responsive UI, accessibility | ✅ Done |
| 8 | Tests, security review, documentation, CI | ✅ Done |
| 29b | Source reporting replaces automatic stream-host blocking (member reports → admin block / disable provider) | ✅ Done |
| 29 | Modular Stremio-compatible provider system (add-on registry, catalogs, ID mapping, source resolution, remote HLS, admin UI, CC0 demo add-ons) | ✅ Done — see [documentation/PROVIDERS.md](documentation/PROVIDERS.md) |

## Verification performed

- `pnpm lint`, `pnpm typecheck` (4 packages) and `pnpm build` all pass.
- **Unit tests:** shared 5/5, web 4/4.
- **API integration tests:** 72/72 against PostgreSQL 16 with real FFmpeg and WebTorrent. 22 of them cover add-on providers: protocol helpers, the SSRF/timeout/size/redirect guards, admin install and permissions, encrypted credentials, catalogs, import, ID mapping, de-duplication, HTTP and remote HLS playback, re-authorization and the no-source state.
- **Playwright E2E:** 11/11, including the provider journey (admin health test → explore catalog → import → play → resume → no-authorized-source title).
- Earlier E2E run: 8/8. The run used both the dev servers and the production bundles (API `dist/` + `vite preview` as a stand-in for nginx) on a freshly migrated and seeded database.
- **Manual browser checks in Chrome:** direct MP4, HLS remux (MKV), HLS transcode (MPEG-4 AVI), HTTP provider and torrent provider all played back. Watching an episode exposes next/previous, and the torrent overlay shows live peers and download progress.
- **Container start sequence** (`docker/api-entrypoint.sh`) run on a fresh database: migrations → seed → serve, then a second start that is idempotent.

### Not verified in the build environment

- **`docker compose up --build`** could not be run because the build sandbox has no access to Docker Hub (`postgres`, `node` and `nginx` base images). The Dockerfiles and compose file pass `docker compose config`, every command the images run was exercised outside containers (see above), and CI includes a `docker compose build` job. **This is the first thing to confirm on a machine with registry access.**
- **The migration SQL was generated from `schema.prisma` with a Prisma-compatible generator**, because Prisma's schema-engine binary couldn't be downloaded in the build sandbox. Table, index, constraint and foreign-key names follow Prisma's conventions, and the whole test suite runs against this schema. To confirm there is no drift on a connected machine, run:
  ```bash
  cd packages/database && npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script
  ```
  The output should be empty. If it isn't, create a follow-up migration with `pnpm db:migrate:dev`.
- **TMDB/AniList sync against the live APIs.** The adapters, cache and dedup are implemented, but the sandbox has no credentials and couldn't reach those hosts. The demo runs entirely on seeded data, as designed.

## Technical decisions

- **Prisma 7 with the `pg` driver adapter** (Rust-free query compiler). The runtime needs no native query engine, which simplifies Docker images. `scripts/db-migrate.mjs` provides an offline migration path that is compatible with `_prisma_migrations`.
- **Express 5** for native async error propagation, **Zod 3** schemas shared with the web app.
- **Demo media is synthesized with FFmpeg** (CC0), so the repository never redistributes third-party content. The torrent demo uses a private tracker and seeder (`demo-media` service) instead of public swarms, which makes it deterministic and offline-capable.
- **Stream tokens in query strings**, scoped to a single session and short-lived, because `<video>` and HLS segment requests can't carry bearer headers.
- **Notifications use polling** (30 s), as the brief allows, to avoid WebSocket infrastructure.
- **Recommendations are deterministic and rule-based** (genre affinity + rating + popularity + friends).
- **`uint8-util` is pinned to 2.2.6** via a pnpm override: 2.3.x breaks WebTorrent 2.8 (`arr2hex` on string info hashes).

## Known issues and limitations

- Add-on providers: archive (`rarUrls`/`zipUrls`…), Usenet, YouTube and external-link streams are recognized but not played. Streams that need `proxyHeaders` are refused. Encrypted HLS is refused by design.
- The `addon_providers` migration was written by hand in Prisma's format (same reason as above). Include it in the `prisma migrate diff` check.

- Streaming sessions are held in process memory. Multi-instance deployments need sticky routing (see SECURITY.md §1).
- HLS output has a single rendition. Quality selection switches between configured source variants.
- HLS seeking is limited to segments already produced (event playlist). The status overlay reports the seconds available.
- Transcoding keeps the first audio track. Audio-track switching works for sources whose HLS manifest has multiple audio renditions.
- No email verification or password reset (no mail service).
- Seeded progress for demo users uses the fictional catalog runtimes, while the actual demo clips are 30–60 seconds long. The real durations replace them as soon as someone plays a title.

## Outstanding / next steps

1. Run `docker compose up --build` on a host with registry access and confirm the full demo, including the torrent title (*Last Train to Meridian*).
2. Confirm there is no migration drift with `prisma migrate diff` (command above).
3. Add a Redis-backed rate-limit store and a shared streaming-session registry for horizontal scaling.
4. Move FFmpeg jobs to a worker queue, and add multi-rendition HLS (ABR) with a quality menu.
5. Email flows (verification, reset) through a pluggable mailer.
6. WebSocket or SSE notifications.
7. Image uploads with server-side re-encoding for avatars and banners.
8. Dependabot, `pnpm audit` and container scanning in CI.
