/**
 * Prepares an isolated test database and a tiny fixture media library:
 * resets the schema, applies migrations, seeds demo data and generates a 6-second
 * H.264 clip + MKV (for HLS) under the test MEDIA_ROOT using FFmpeg.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { testEnv } from './env.js';

export default async function setup() {
  const root = path.resolve(__dirname, '../../..');
  const env: NodeJS.ProcessEnv = { ...process.env, ...testEnv };
  const media = env.MEDIA_ROOT!;
  const demo = path.join(media, 'demo');
  mkdirSync(path.join(demo, 'subtitles'), { recursive: true });
  mkdirSync(path.join(demo, 'torrent'), { recursive: true });
  const clip = path.join(demo, 'nexus-sample-01.mp4');
  if (!existsSync(clip)) {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '24', '-c:a', 'aac', '-movflags', '+faststart', clip]);
    if (r.status !== 0) throw new Error('ffmpeg is required for the test suite');
  }
  for (let i = 2; i <= 8; i++) copyFileSync(clip, path.join(demo, `nexus-sample-0${i}.mp4`));
  copyFileSync(clip, path.join(demo, 'torrent', 'nexus-open-demo.mp4'));
  if (!existsSync(path.join(demo, 'nexus-sample-remux.mkv'))) {
    spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', clip, '-c', 'copy', path.join(demo, 'nexus-sample-remux.mkv')]);
  }
  copyFileSync(path.join(demo, 'nexus-sample-remux.mkv'), path.join(demo, 'nexus-sample-transcode.avi'));
  mkdirSync(path.join(demo, 'hls'), { recursive: true });
  if (!existsSync(path.join(demo, 'hls', 'index.m3u8'))) {
    spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', clip, '-c', 'copy', '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
      '-hls_segment_filename', path.join(demo, 'hls', 'seg_%03d.ts'), path.join(demo, 'hls', 'index.m3u8')]);
  }
  writeFileSync(path.join(demo, 'subtitles', 'sample.en.vtt'), 'WEBVTT\n\n1\n00:00:00.500 --> 00:00:03.000\nHello from the test suite\n');
  writeFileSync(path.join(demo, 'subtitles', 'sample.es.vtt'), 'WEBVTT\n\n1\n00:00:00.500 --> 00:00:03.000\nHola\n');
  writeFileSync(path.join(media, 'outside-secret.txt'), 'not a video');

  execFileSync(process.execPath, [path.join(root, 'scripts/db-reset.mjs')], { env, stdio: 'inherit' });
  // On Windows the bin shim is tsx.cmd, which needs a shell to run.
  const win = process.platform === 'win32';
  execFileSync(path.join(root, `packages/database/node_modules/.bin/tsx${win ? '.cmd' : ''}`), ['seed/index.ts', '--force'], { cwd: path.join(root, 'packages/database'), env, stdio: 'inherit', shell: win });
}
