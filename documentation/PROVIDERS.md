# Add-on providers (Stremio add-on protocol)

Just Side Watching does not depend on any single torrent index, metadata service or streaming
service. Catalogs, metadata, streams and subtitles can come from any number of **add-on
providers** that an administrator installs and approves. Providers speak the documented
[Stremio add-on protocol](https://stremio.github.io/stremio-addon-sdk/protocol.html), so existing
add-ons work without changes, and new ones can be written with the official SDK.

No third-party provider is pre-configured. The project ships only the CC0 demo providers described
below. Installing a provider is an administrator decision that has to come with a licensing
statement.

- [Concepts](#concepts)
- [Supported protocol surface](#supported-protocol-surface)
- [ID mapping](#id-mapping)
- [Source resolution](#source-resolution)
- [Provider management](#provider-management)
- [Configuration](#configuration)
- [Security model](#security-model)
- [Licensing requirements](#licensing-requirements)
- [The demo providers](#the-demo-providers)
- [Writing a provider](#writing-a-provider)
- [Code map](#code-map)

## Concepts

| Concept | What it means here |
| --- | --- |
| **Provider** | One installed add-on: its manifest URL, the manifest, permissions, settings, encrypted credentials, health, priority and licensing statement (`AddonProvider` table). |
| **Catalog** | A list of titles a provider publishes (`catalog` resource). It can be browsed and searched on **Explore providers** whether or not anything is streamable. |
| **Import** | Opening a provider title writes it to the local catalog on demand (metadata, seasons, episodes, specials, alternative titles) and records the provider's IDs. Nothing is imported in bulk. |
| **Source** | A playable stream. Server-configured sources (local files, approved URLs or torrents) and add-on sources share one table (`MediaSource`) and one playback pipeline. |
| **Resolution** | Asking every enabled stream provider for a title or episode, validating the answers, de-duplicating them and storing one row per unique source. |

## Supported protocol surface

| Protocol element | Support |
| --- | --- |
| Transport | HTTP(S) add-ons: `…/manifest.json`. `stremio://` URLs are treated as `https://`. |
| Manifest | `id`, `version`, `name`, `description`, `types`, `catalogs` (with `extra`, plus the legacy `extraSupported`/`extraRequired`/`genres`), `resources` as strings or `{ name, types, idPrefixes }`, top-level `idPrefixes`, `logo`, `behaviorHints` (`p2p`, `adult`, `configurable`, `configurationRequired`). Validated with Zod; invalid manifests are rejected with the failing fields. |
| `catalog` | `/catalog/{type}/{id}[/{extra}].json` with `search`, `genre` and `skip` extras. Required extras are enforced. Catalogs can be switched off per provider. |
| `meta` | `/meta/{type}/{id}.json`, including `videos` (seasons, episodes, specials as season 0), `released`, `runtime`, `language`, `cast`, `trailers`, the cross-references `imdb_id` / `moviedb_id` / `kitsu_id`, and the common non-standard `aliases` / `originalName`. |
| `stream` | `url` (direct HTTP or `.m3u8` HLS), `infoHash` + `fileIdx` + `sources` (`tracker:` entries), `name`/`title`/`description`, `subtitles`, `behaviorHints` (`filename`, `videoSize`, `bingeGroup`). `ytId`, `externalUrl` and `nzbUrl` are recognized and skipped with a reason. Archive streams are not supported. Streams that need `proxyHeaders` are refused. |
| `subtitles` | `/subtitles/{type}/{id}.json`. Tracks are merged into the resolved sources and served as WebVTT (SRT is converted). |
| Types | `movie`, `series` and `anime` (anime maps to the anime media types). `channel`/`tv` are ignored. |
| Caching | Responses are cached in PostgreSQL per provider (metadata and catalogs: `cacheMinutes`, streams: `streamCacheMinutes`). |

Extra arguments are encoded the way the protocol describes (`/catalog/movie/top/search=ice%20age&skip=100.json`). Series video IDs keep literal colons (`tt0944947:1:2`).

## ID mapping

Titles carry IDs from many schemes. They are stored once and mapped in both directions:

| Scheme | Title | Episode | Stored as |
| --- | --- | --- | --- |
| IMDb | `tt0944947` | `tt0944947:1:2` | `ExternalMediaId(IMDB)` |
| TMDB | `tmdb:1399` | `tmdb:1399:1:2` | `ExternalMediaId(TMDB, "tv:1399")` (same as the TMDB metadata adapter) |
| Kitsu | `kitsu:1376` | `kitsu:1376:12` (absolute number) | `ExternalMediaId(KITSU)` |
| AniList / MAL | `anilist:21`, `mal:21` | `anilist:21:12` | `ExternalMediaId(ANILIST / MAL)` |
| Internal | `jsw:<uuid>` | `jsw:<uuid>:<season>:<episode>` | the media row itself |
| Add-on specific | anything else | the `videos[].id` values | `AddonMediaLink` rows (provider, ID, type → media, episode) |

When a stream is needed, every known ID for the title (or episode) is turned into candidate
`(type, id)` pairs. Each provider gets the first candidate its manifest accepts (types and
`idPrefixes`). A provider that only publishes streams for IMDb IDs therefore works for any title
that has an IMDb ID, whichever provider the metadata came from.

Imports de-duplicate across providers: shared external IDs first, then normalized title (any title
or alternative title) with a release year within ±1 and a compatible type. Titles already linked by
ID are updated in place.

## Source resolution

`GET /api/v1/media/:id/sources[?episodeId=&refresh=1]`

1. Enabled providers that have the `stream` resource, stream permission and a recorded license are
   asked in parallel, each bounded by its own timeout.
2. Every stream object is validated (Zod, bounded sizes) and classified against the provider's
   permissions: allowed kinds (HTTP / HLS / torrent) and, only if the administrator restricted
   them, allowed stream hosts. By default any public host is accepted. Rejected streams are
   counted and reported with a reason.
3. Characteristics are parsed from the stream text and hints: resolution, HDR, codec, size,
   seeders, audio and subtitle languages (markers like 🔊/💬, language words, flag emojis) and
   sub/dub/dual-audio variants.
4. Identical sources are de-duplicated across providers (torrents by info hash + file index,
   URLs by normalized URL). The provider highest in the priority order keeps the row, and the
   others are listed as "also offered by".
5. One `MediaSource` row per unique source is upserted. Sources a provider stopped returning are
   disabled.
6. The response lists sources best first (server sources, then provider priority, then
   resolution), plus a diagnostic entry per provider (`ok`, `empty`, `error`, `timeout`,
   `unsupported`) with latency and message.

Titles with no source show **No authorized source** and stay in the catalog for tracking, ratings
and reviews.

### Playback

All kinds share `MediaSourceProvider` (`apps/api/src/providers`):

| Kind | Provider | How it plays |
| --- | --- | --- |
| `LOCAL` | `LocalMediaProvider` | Files under `MEDIA_ROOT`, direct or HLS (remux/transcode). |
| `HTTP` | `HttpMediaProvider` | Byte-range proxy through the SSRF guard. The browser never sees the upstream URL. |
| `HLS` | `HlsMediaProvider` | Remote playlists are fetched server-side and every URI is rewritten to an opaque session reference (`r<n>`). Segments are proxied. Encrypted/DRM playlists are refused. |
| `TORRENT` | `TorrentMediaProvider` | Magnet built from `infoHash` + trackers; `fileIdx` selects the file. No seeding unless `TORRENT_SEED_ENABLED=true`. |

Before any session starts, an add-on source is **re-authorized** against the provider's current
state. The provider must still be enabled, permitted to stream that kind, and licensed. The source
must not be blocked by an administrator, and the host must still be allowed if the provider's hosts
are restricted. A provider limited to administrators only serves administrators. Then the
kind-specific checks run (SSRF guard, torrent size limit, path validation). Progress, history and
"continue watching" behave exactly like any other source.

## Provider management

**Admin → Providers** (and `/api/v1/admin/providers*`):

- **Install**: enter a manifest URL. **Check** fetches and validates the manifest and shows its
  resources, media types, ID prefixes, catalogs and warnings (P2P, adult, configuration
  required, plain HTTP). Installing requires a licensing statement and an explicit authorization
  confirmation. New providers can stream HTTP/HLS (torrent is opt-in) from any public host.
  Turn on **Restrict stream hosts** to limit them to a list.
- **Enable / disable** (disabling hides and disables its sources immediately), **remove** (its
  sources and ID links go with it), **priority order** (up/down; decides de-duplication winners
  and ordering).
- **Configure**: per-resource permissions (catalogs, metadata, streams, subtitles), allowed stream
  kinds, optional stream-host restriction, administrators-only mode, timeout, cache durations, catalog
  on/off, licensing statement.
- **Credentials**: a configuration path segment (for add-ons configured through their URL) and/or
  request headers. They are write-only, encrypted at rest, and never returned or logged.
- **Reports**: the provider row shows how many of its sources have open member reports.
- **Test**: re-reads the manifest (version updates are picked up and an ID change is flagged), probes
  one catalog, and records health (`HEALTHY`, `DEGRADED`, `DOWN`) and latency. Health is also
  checked every `PROVIDER_HEALTH_INTERVAL_MINUTES` and tracked passively from normal requests.

## Reporting sources

Streams are not judged automatically: the server never guesses whether a stream is accurate,
authorized or working. Instead members review them:

1. Every source card (details page) and the player's top bar have a **Report** button. Reasons:
   does not play, wrong title or episode, wrong language or subtitles, poor or mislabeled quality,
   unauthorized or infringing content, harmful or malicious, other. Each member can report a source once.
2. Reporting alone hides nothing. Reports appear under **Admin → Reports** with the title, episode,
   source label, kind and provider, and the provider row shows its open-report count.
3. The administrator decides: **Block source & resolve** (the source disappears for everyone and
   any live stream of it stops; later re-resolutions never bring it back), **Block & disable
   provider**, **Resolve** without action, or **Dismiss**. A blocked source can be restored by
   re-enabling it under **Admin → Sources**.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PROVIDER_ALLOWED_HOSTS` | *(empty)* | If set, providers can only be installed from these hosts (`*.example.org` supported). |
| `PROVIDER_ALLOW_PRIVATE_HOSTS` | *(empty)* | Provider hosts allowed to resolve to private/loopback addresses. In `DEMO_MODE` the host of `DEMO_HTTP_BASE_URL` is added automatically. |
| `PROVIDER_SECRET_KEY` | derived from `JWT_ACCESS_SECRET` | Key for AES-256-GCM credential encryption. Set a dedicated value in production. Changing it makes stored credentials unreadable. |
| `PROVIDER_MAX_RESPONSE_KB` | `2048` | Maximum size of a provider response. |
| `PROVIDER_HEALTH_INTERVAL_MINUTES` | `30` | Background health checks (`0` disables them). |
| `HTTP_SOURCE_ALLOW_PRIVATE_HOSTS` | | Stream hosts that may resolve to private addresses (e.g. `demo-media` in Docker). |
| `SEED_DEMO_PROVIDERS` | `true` | The demo seed registers the two demo providers. |

Per provider settings (`timeoutMs`, `cacheMinutes`, `streamCacheMinutes`, `disabledCatalogs`) and
permissions are edited in the UI.

## Security model

Every provider response is untrusted input:

- **SSRF**: manifest and resource requests allow only `http(s)`, reject credentials in URLs, honour
  `PROVIDER_ALLOWED_HOSTS`, and refuse private, loopback, link-local and metadata addresses unless
  the host is explicitly allowed. The check runs before the request **and** at connect time
  (custom DNS lookup), so DNS rebinding cannot bypass it. Redirects are followed manually (max 3) and
  re-validated.
- **Streams cannot reach internal systems**: stream, playlist, segment and subtitle URLs go through
  the same SSRF guard. A provider cannot point the server at a private, loopback, link-local or
  metadata address, whatever its host settings. Administrators can additionally restrict a provider to
  a list of hosts. Remote HLS URIs are rewritten so that the browser
  only talks to this server, and torrent web seeds and trackers are filtered by the existing torrent
  sanitizer.
- **Malicious responses**: hard timeouts, a response size cap, JSON-only parsing, and Zod schemas
  with bounded strings and arrays. Invalid items are dropped and counted. IDs are restricted to a
  safe character set and URL-encoded in paths, so a hostile ID such as `../../x` cannot change
  the request path. Images are limited to `http(s)` URLs or small inline image data URIs. Segment
  content types are allow-listed.
- **Credential leakage**: credentials are AES-256-GCM encrypted at rest. API responses only say *which*
  credentials exist. Credential headers are sent only to the provider's own host, never to a
  redirect target. Errors and logs never include provider or stream URLs, and the browser never
  receives a locator.
- **Untrusted file paths**: torrent file paths are validated (no absolute paths or `..`), only
  video files can be selected, `fileIdx` is bounds-checked, and nothing obtained from a provider is
  ever executed.
- **Authorization**: only administrators can install, configure or remove providers. Every add-on
  source is re-checked against current provider permissions right before playback. Ordinary users
  can browse, import titles (rate-limited) and play sources — nothing else.
- **No DRM circumvention**: encrypted HLS (`EXT-X-KEY` with any method other than `NONE`) is refused,
  and external/paid-service links (`externalUrl`) are not played inside the app.

## Licensing requirements

- Install only providers whose content this server is **authorized** to stream: your own media,
  public-domain or openly licensed works, or content you have licensed. Unauthorized torrent indexes,
  scrapers and services that circumvent DRM must not be installed. The project does not
  configure any by default and its documentation does not recommend any.
- Every provider records a licensing / authorization statement at install time. It is required,
  shown with each of its sources and checked before playback.
- Torrent (P2P) streams are opt-in per provider. The server downloads only to play, and never seeds
  unless `TORRENT_SEED_ENABLED=true` is set deliberately.
- Paid services remain optional. Nothing in the demo or the tests needs a subscription.

## The demo providers

The demo-media service (`pnpm demo-media`, or the `demo-media` Docker service) serves two add-ons that
only reference media generated locally by FFmpeg (CC0 1.0):

| Manifest | What it offers |
| --- | --- |
| `/addon/manifest.json` (JSW Demo Provider) | Five catalogs: Open Movies with search, genre and paging; World Cinema; Coming Soon; Open Series; Seasonal Anime with Fall 2026 and Winter 2027 genres. Also metadata with original-language and alternative titles, a series with a special, and an anime with sub and dub variants plus an OVA. Streams are HTTP MP4, HLS and a torrent on the private demo tracker, and subtitles are served as well. Two Blender open movies are listed **without** streams to show the "no authorized source" state. |
| `/addon-mirror/manifest.json` (JSW Demo Mirror) | Streams only. It returns one stream that is identical to the main provider's, which shows de-duplication, and an extra HLS stream, which shows that several providers can serve the same title. |

The demo seed registers both (enabled, approved for the demo media host). The full flow works with
no paid service: provider discovery, then catalog retrieval, on-demand import, source resolution,
playback, and finally progress persistence. It is covered by `apps/api/test/providers.test.ts` and
`tests/e2e/providers.spec.ts`.

## Writing a provider

Any implementation of the protocol works. The official
[`stremio-addon-sdk`](https://github.com/Stremio/stremio-addon-sdk) is the quickest route:

```js
const { addonBuilder, serveHTTP } = require('stremio-addon-sdk');
const builder = new addonBuilder({
  id: 'org.example.archive', version: '1.0.0', name: 'Example Archive',
  resources: ['catalog', 'meta', 'stream'], types: ['movie'], idPrefixes: ['example:'],
  catalogs: [{ type: 'movie', id: 'archive', name: 'Archive', extra: [{ name: 'search' }] }],
});
builder.defineCatalogHandler(async () => ({ metas: [/* { id, type, name, poster } */] }));
builder.defineMetaHandler(async ({ id }) => ({ meta: { id, type: 'movie', name: '…' } }));
builder.defineStreamHandler(async ({ id }) => ({ streams: [{ url: 'https://media.example.org/film.mp4', name: 'Archive\n1080p', title: '🔊 en · 💬 en' }] }));
serveHTTP(builder.getInterface(), { port: 7000 });
```

Then install `http://your-host:7000/manifest.json` under Admin → Providers and approve
`media.example.org` as a stream host. `apps/api/src/addons/demo-addon.ts` is a dependency-free
implementation you can use as a reference.

## Code map

| Path | Responsibility |
| --- | --- |
| `apps/api/src/services/addons/protocol.ts` | Zod schemas for manifests, metas, videos, streams and subtitles, plus resource URL building. |
| `apps/api/src/services/addons/client.ts` | SSRF-guarded fetch with timeouts, size limits and redirect checks. |
| `apps/api/src/services/addons/registry.ts` | Install, update, order, test, health tracking and the DTOs. |
| `apps/api/src/services/addons/secrets.ts` | Credential encryption. |
| `apps/api/src/services/addons/resources.ts` | Cached resource requests. |
| `apps/api/src/services/addons/ids.ts` | ID parsing and cross-provider mapping. |
| `apps/api/src/services/addons/catalog.ts` | Catalog browse and search, metadata normalization and on-demand import. |
| `apps/api/src/services/addons/streams.ts` | Stream classification, de-duplication, resolution and pre-playback authorization. |
| `apps/api/src/services/addons/characteristics.ts` | Resolution, language, size and variant parsing. |
| `apps/api/src/providers/hls.ts` | Remote HLS proxy. |
| `apps/api/src/addons/demo-addon.ts` | The CC0 demo add-ons. |
| `apps/web/src/pages/admin/Providers.tsx` | Provider management UI. |
| `apps/web/src/pages/Explore.tsx` | Provider catalog browsing. |
| `apps/web/src/components/Sources.tsx` | Source characteristics, diagnostics and the "no authorized source" state. |
