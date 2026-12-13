# Security

## Reporting a vulnerability

Please report suspected vulnerabilities privately through the repository's *Security → Report a vulnerability* feature, not in a public issue. Include reproduction steps and the affected version.

## Implemented protections

| Area | Measures |
|---|---|
| Passwords | bcrypt (cost 12 by default), constant-time comparison, bcrypt always runs (even for unknown users) to limit user enumeration by timing |
| Sessions | Short-lived JWT access tokens; rotating refresh tokens stored as SHA-256 hashes; `HttpOnly`, `SameSite=Strict`, path-scoped cookies (`Secure` when `COOKIE_SECURE=true`); password change revokes other sessions; disabled accounts lose their sessions |
| CSRF | Double-submit token required for the cookie-authenticated refresh endpoint; every other endpoint uses `Authorization: Bearer` |
| Authorization | `requireAuth` / `requireAdmin` middleware; owner checks on reviews, comments and lists; privacy enforced in services through `canView` / `visibleToViewerWhere` |
| Input | Zod validation of every body and query; JSON body limit 200 KB; avatar/banner URLs limited to `http(s)` or site-relative paths |
| Rate limiting | Auth (20 / 15 min), sensitive actions such as password change and account deletion (10 / h), writes (60 / min), whole API (600 / min) |
| Headers | Helmet (CSP, frame options, no-sniff, referrer policy); HSTS and `upgrade-insecure-requests` only when served over HTTPS; nginx adds a permissions policy |
| CORS | Explicit origin allow-list with credentials |
| SSRF | HTTP sources: http(s) only, no URL credentials, host allow-list, every resolved address must be public (unless explicitly allowed), DNS re-checked at connect time, redirects re-validated. Torrents: web seeds and exact-source URLs that fail the allow-list are removed; private trackers are dropped unless allowed |
| Add-on providers | Only administrators install providers, and an install needs a licensing statement. Manifest and resource requests go through the same SSRF guard (optional `PROVIDER_ALLOWED_HOSTS`, private addresses only through `PROVIDER_ALLOW_PRIVATE_HOSTS`, DNS checked at connect time, redirects re-validated) with timeouts and a response-size cap. Every response is validated with bounded Zod schemas, and IDs are restricted and URL-encoded. Stream, HLS and subtitle URLs may use any public host by default (an admin can restrict a provider to a host list), but private, internal and metadata addresses are always refused. Members report bad sources and administrators block them; nothing is removed automatically. Remote HLS URIs are rewritten to opaque references, and encrypted HLS is refused. Credentials are AES-256-GCM encrypted (`PROVIDER_SECRET_KEY`), never returned, and only sent to the provider's own host. Every add-on source is re-authorized against the provider's current permissions before playback. See [documentation/PROVIDERS.md](documentation/PROVIDERS.md#security-model) |
| Path traversal | Local sources and subtitle files are resolved with `realpath` and must stay inside `MEDIA_ROOT`; torrent file paths containing `..` or absolute paths are rejected |
| Torrent safety | Only administrators can create sources; magnets and `.torrent` files are validated (info hash, license, size cap); files are never executed; only video extensions are selectable; no uploading unless `TORRENT_SEED_ENABLED=true`; per-session temp directories are deleted |
| Resource quotas | Global and per-user concurrent streams, idle timeout, storage cap with LRU eviction, torrent size cap, metadata fetch timeouts |
| Secrets | Never returned by the API; source locators are admin-only; logs redact auth headers, cookies, passwords and locators |
| Errors | Internal errors return a generic message; stream errors are sanitized so they don't leak paths, URLs or magnets |

## Limitations to address before a public production deployment

1. **Horizontal scaling.** Streaming sessions, the HLS job registry, the WebTorrent client and the sync queue live in process memory. Running several API replicas needs sticky sessions keyed on the stream ID, or a move to a shared store plus a dedicated streaming tier. Rate limits also use the in-memory store, so they should move to Redis.
2. **Transcoding cost.** FFmpeg runs on the API host. A public instance should move transcoding to separate workers with CPU limits and a queue.
3. **Email flows.** There is no email verification, password reset or new-login alerts.
4. **Content moderation.** Reports and moderation are manual. There is no automated abuse detection, and there are no per-user rate limits on comments beyond the generic write limiter.
5. **Uploaded images.** Avatars and banners are external URLs loaded by viewers' browsers, which can disclose their IPs to third-party hosts. Self-hosted uploads with re-encoding would be safer.
6. **Torrent network exposure.** WebTorrent opens outbound peer connections, and DHT when enabled. Run the API in a network segment where that traffic is acceptable, or set `TORRENT_DHT_ENABLED=false` and use only trusted trackers.
7. **Legal compliance.** Operators must have the rights to every configured source. Nexus provides no takedown workflow beyond disabling or deleting sources.
8. **Secrets management.** Secrets come from environment variables. Use your platform's secret store, and rotate `JWT_*` (rotating invalidates all sessions).
9. **Dependency and image scanning.** CI runs lint, tests and builds, but not SCA or container scanning. Add Dependabot, `pnpm audit` and an image scanner.
10. **Prisma schema engine.** `prisma migrate deploy` downloads its schema engine binary on first use. Air-gapped hosts can use `node scripts/db-migrate.mjs`, which applies the same SQL and records it in `_prisma_migrations`.
