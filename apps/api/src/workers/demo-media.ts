/**
 * Demo media service (docker compose service "demo-media", or `pnpm demo-media` locally).
 *
 * Provides the self-contained infrastructure that the demo sources point at:
 *  1. Generates the CC0 sample media if missing.
 *  2. Serves /demo files over HTTP with byte-range support (target for HttpMediaProvider).
 *  3. Runs a private BitTorrent tracker and seeds the CC0 demo torrent, so the
 *     TorrentMediaProvider can be demonstrated without depending on public swarms.
 *
 *  4. Serves the bundled demonstration add-ons (Stremio add-on protocol) at /addon and /addon-mirror.
 *
 * Seeding only happens here, only for this generated CC0 file, and only when
 * DEMO_SEEDER_ENABLED=true (the default for this service). The API itself never seeds
 * unless TORRENT_SEED_ENABLED=true.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createDemoAddonRouter } from '../addons/demo-addon.js';
import { config } from '../lib/config.js';
import { DEMO_DIR, generateSamples, TORRENT_META } from './generate-samples.js';

const HTTP_PORT = Number(process.env.DEMO_HTTP_PORT ?? 8090);
const TRACKER_PORT = Number(process.env.DEMO_TRACKER_PORT ?? 8000);
const SEED = (process.env.DEMO_SEEDER_ENABLED ?? 'true') === 'true';

async function main() {
  const dir = await generateSamples();

  const app = express();
  app.get('/health', (_req, res) => res.json({ ok: true, seeding: SEED }));
  app.use('/demo', express.static(dir, { acceptRanges: true, index: false, dotfiles: 'deny', fallthrough: false }));
  const publicBase = (process.env.DEMO_HTTP_BASE_URL ?? `http://localhost:${HTTP_PORT}`).replace(/\/$/, '');
  const trackerUrl = process.env.DEMO_TRACKER_URL ?? `http://localhost:${TRACKER_PORT}/announce`;
  app.use(await createDemoAddonRouter({ mediaBaseUrl: publicBase, trackerUrl, demoDir: dir }));
  console.log(`[demo-media] Demo add-ons at ${publicBase}/addon/manifest.json and ${publicBase}/addon-mirror/manifest.json`);
  app.listen(HTTP_PORT, '0.0.0.0', () => console.log(`[demo-media] HTTP sample server on :${HTTP_PORT}/demo`));

  if (!SEED) {
    console.log('[demo-media] DEMO_SEEDER_ENABLED=false — tracker and seeder not started');
    return;
  }
  const { Server } = await import('bittorrent-tracker');
  const tracker = new Server({ udp: false, http: true, ws: false, stats: false, trustProxy: false });
  tracker.on('error', (err: Error) => console.error('[demo-media] tracker error', err.message));
  await new Promise<void>((resolve) => tracker.listen(TRACKER_PORT, '0.0.0.0', () => resolve()));
  console.log(`[demo-media] Tracker listening on :${TRACKER_PORT}/announce`);

  const { default: WebTorrent } = await import('webtorrent');
  const client = new WebTorrent({ dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false });
  const announce = process.env.DEMO_SEED_ANNOUNCE ?? `http://127.0.0.1:${TRACKER_PORT}/announce`;
  const torrentBuf = await readFile(path.join(DEMO_DIR(), TORRENT_META));
  client.add(torrentBuf, { path: path.join(DEMO_DIR(), 'torrent'), announce: [announce] }, (t: { infoHash: string; done: boolean; on: (e: string, cb: () => void) => void }) => {
    console.log(`[demo-media] Seeding CC0 demo torrent ${t.infoHash} (complete=${t.done}) via ${announce}`);
  });
  client.on('error', (err: Error) => console.error('[demo-media] webtorrent error', err.message));

  const stop = () => { tracker.close(); client.destroy(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

void config; // ensure configuration (MEDIA_ROOT) is validated
main().catch((err) => { console.error(err); process.exit(1); });
