/**
 * Generates the openly licensed (CC0) demo media used by Nexus demo mode:
 * short H.264/AAC MP4 clips, a Matroska file (exercises HLS remuxing), an AVI with MPEG-4 Part 2
 * video (exercises HLS transcoding), WebVTT subtitles, and a .torrent for the torrent demo.
 *
 * Everything is synthesized locally with FFmpeg, so no third-party media is downloaded or redistributed.
 * Output: $MEDIA_ROOT/demo
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createTorrent from 'create-torrent';
import { config } from '../lib/config.js';

export const DEMO_DIR = () => path.join(config.MEDIA_ROOT, 'demo');
export const TORRENT_FILE = 'torrent/nexus-open-demo.mp4';
export const TORRENT_META = 'nexus-open-demo.torrent';

const palettes = [
  ['0x1a1033', '0x8b5cf6', '0x0b0d12'],
  ['0x0b1d2e', '0x38bdf8', '0x0b0d12'],
  ['0x2e0b16', '0xf43f5e', '0x0b0d12'],
  ['0x0b2e1d', '0x22c55e', '0x0b0d12'],
  ['0x2e220b', '0xf59e0b', '0x0b0d12'],
  ['0x14123a', '0x6366f1', '0x0b0d12'],
  ['0x2a0b2e', '0xd946ef', '0x0b0d12'],
  ['0x0b2a2e', '0x14b8a6', '0x0b0d12'],
];

export const CLIPS = palettes.map((_, i) => `nexus-sample-${String(i + 1).padStart(2, '0')}.mp4`);
export const LEGACY_MKV = 'nexus-sample-remux.mkv';
export const LEGACY_AVI = 'nexus-sample-transcode.avi';

function ff(args: string[]) {
  const r = spawnSync(config.FFMPEG_PATH, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`ffmpeg failed (${r.status}) for ${args[args.length - 1]}`);
}

function source(i: number, seconds: number) {
  const [c0, c1, c2] = palettes[i % palettes.length];
  const type = ['radial', 'linear', 'circular', 'spiral'][i % 4];
  return ['-f', 'lavfi', '-i', `gradients=size=854x480:rate=24:speed=0.015:c0=${c0}:c1=${c1}:c2=${c2}:nb_colors=3:type=${type}:seed=${i + 7}`,
    '-f', 'lavfi', '-i', `sine=frequency=${180 + i * 40}:sample_rate=48000,volume=0.12`, '-t', String(seconds)];
}

function overlay(label: string) {
  const safe = label.replace(/[':\\]/g, '');
  return `drawtext=text='${safe}':fontsize=42:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2-20,` +
    `drawtext=text='Nexus demo media · CC0 · %{pts\\:hms}':fontsize=18:fontcolor=white@0.8:x=(w-text_w)/2:y=h-50`;
}

function vtt(lang: 'en' | 'es', seconds: number): string {
  const lines = lang === 'en'
    ? ['Welcome to the Nexus demo.', 'This clip is generated locally and released as CC0.', 'Seek around — the timer shows the exact position.', 'Subtitles are served as WebVTT.']
    : ['Bienvenido a la demostración de Nexus.', 'Este clip se genera localmente y se publica como CC0.', 'Avanza o retrocede: el temporizador muestra la posición.', 'Los subtítulos se sirven en WebVTT.'];
  const fmt = (s: number) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000`;
  const step = Math.floor(seconds / lines.length);
  return 'WEBVTT\n\n' + lines.map((l, i) => `${i + 1}\n${fmt(i * step + 1)} --> ${fmt(i * step + step - 1)}\n${l}\n`).join('\n');
}

export async function generateSamples(force = false) {
  const dir = DEMO_DIR();
  await mkdir(path.join(dir, 'torrent'), { recursive: true });
  await mkdir(path.join(dir, 'subtitles'), { recursive: true });
  for (let i = 0; i < CLIPS.length; i++) {
    const out = path.join(dir, CLIPS[i]);
    if (!force && existsSync(out)) continue;
    console.log(`Generating ${CLIPS[i]}`);
    ff([...source(i, 45), '-vf', overlay(`Sample Clip ${i + 1}`), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-g', '48', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out]);
  }
  if (force || !existsSync(path.join(dir, LEGACY_MKV))) {
    console.log(`Generating ${LEGACY_MKV}`);
    ff([...source(5, 30), '-vf', overlay('Matroska Remux Sample'), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', path.join(dir, LEGACY_MKV)]);
  }
  if (force || !existsSync(path.join(dir, LEGACY_AVI))) {
    console.log(`Generating ${LEGACY_AVI}`);
    ff([...source(6, 30), '-vf', overlay('Legacy AVI Transcode Sample'), '-c:v', 'mpeg4', '-q:v', '6', '-c:a', 'libmp3lame', '-b:a', '96k', path.join(dir, LEGACY_AVI)]);
  }
  const torrentVideo = path.join(dir, TORRENT_FILE);
  if (force || !existsSync(torrentVideo)) {
    console.log(`Generating ${TORRENT_FILE}`);
    ff([...source(2, 60), '-vf', overlay('Torrent Stream Sample'), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-g', '48', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', torrentVideo]);
  }
  // HLS rendition (VOD playlist + MPEG-TS segments) for the remote-HLS provider demo.
  const hlsDir = path.join(dir, 'hls');
  if (force || !existsSync(path.join(hlsDir, 'index.m3u8'))) {
    console.log('Generating hls/index.m3u8');
    await mkdir(hlsDir, { recursive: true });
    ff(['-i', path.join(dir, CLIPS[2]), '-c', 'copy', '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(hlsDir, 'seg_%03d.ts'), path.join(hlsDir, 'index.m3u8')]);
  }
  for (const lang of ['en', 'es'] as const) {
    await writeFile(path.join(dir, 'subtitles', `sample.${lang}.vtt`), vtt(lang, 45));
  }
  const torrentPath = path.join(dir, TORRENT_META);
  if (force || !existsSync(torrentPath)) {
    const announce = process.env.DEMO_TRACKER_URL ?? 'http://localhost:8000/announce';
    const buf: Buffer = await new Promise((resolve, reject) =>
      createTorrent(torrentVideo, { name: 'nexus-open-demo.mp4', announceList: [[announce]], comment: 'Nexus demo media, CC0 1.0 (public domain dedication)', createdBy: 'Nexus', private: false, pieceLength: 256 * 1024 }, (err: Error | null, t: Buffer) => (err ? reject(err) : resolve(t))),
    );
    await writeFile(torrentPath, buf);
    console.log(`Created ${TORRENT_META}`);
  }
  await writeFile(path.join(dir, 'LICENSE.txt'), 'All files in this folder were generated by Nexus with FFmpeg test sources.\nThey are dedicated to the public domain under CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/\n');
  return dir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateSamples(process.argv.includes('--force')).then((d) => console.log(`Demo media ready in ${d}`)).catch((e) => { console.error(e); process.exit(1); });
}
