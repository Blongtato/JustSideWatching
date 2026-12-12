import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { config } from '../lib/config.js';
import { logger } from '../lib/logger.js';

export interface ProbeResult {
  formatName: string;
  durationSeconds: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  audioTracks: Array<{ index: number; codec: string; language: string | null }>;
}

/** Runs ffprobe on a file path or a stream (first bytes of a remote/torrent file). */
export function probe(input: string | Readable, timeoutMs = 20_000): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', typeof input === 'string' ? input : 'pipe:0'];
    const proc = spawn(config.FFPROBE_PATH, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.stdin.on('error', () => {}); // ffprobe may close stdin early once it has enough data
    if (typeof input !== 'string') {
      input.on('error', () => proc.stdin.end());
      input.pipe(proc.stdin);
    } else proc.stdin.end();
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('close', () => {
      clearTimeout(timer);
      if (typeof input !== 'string') input.destroy();
      try {
        const j = JSON.parse(out) as { format?: { format_name?: string; duration?: string }; streams?: Array<{ index: number; codec_type: string; codec_name: string; tags?: { language?: string } }> };
        const streams = j.streams ?? [];
        const video = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg' && s.codec_name !== 'png');
        const audios = streams.filter((s) => s.codec_type === 'audio');
        const duration = Number(j.format?.duration);
        resolve({
          formatName: j.format?.format_name ?? '',
          durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
          videoCodec: video?.codec_name ?? null,
          audioCodec: audios[0]?.codec_name ?? null,
          audioTracks: audios.map((a) => ({ index: a.index, codec: a.codec_name, language: a.tags?.language ?? null })),
        });
      } catch {
        reject(new Error(`ffprobe failed: ${err.slice(0, 300) || 'no output'}`));
      }
    });
  });
}

const DIRECT_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1']);
const DIRECT_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis']);

export type PlaybackPlan = { mode: 'direct' } | { mode: 'hls'; videoCopy: boolean; audioCopy: boolean };

/** Decides whether the browser can play the file as-is or needs an HLS remux/transcode. */
export function planPlayback(p: ProbeResult, fileName: string): PlaybackPlan {
  const ext = path.extname(fileName).toLowerCase();
  const containerOk = (ext === '.mp4' || ext === '.m4v' || ext === '.webm' || ext === '.ogv') &&
    (p.formatName.includes('mp4') || p.formatName.includes('webm') || p.formatName.includes('matroska') || p.formatName.includes('ogg'));
  const videoOk = !p.videoCodec || DIRECT_VIDEO.has(p.videoCodec);
  const audioOk = !p.audioCodec || DIRECT_AUDIO.has(p.audioCodec);
  if (containerOk && videoOk && audioOk) return { mode: 'direct' };
  return { mode: 'hls', videoCopy: p.videoCodec === 'h264', audioCopy: p.audioCodec === 'aac' || p.audioCodec === 'mp3' };
}

/** Starts an FFmpeg HLS job writing index.m3u8 + segments into outDir. */
export async function startHls(input: string | Readable, outDir: string, plan: Extract<PlaybackPlan, { mode: 'hls' }>): Promise<ChildProcess> {
  await mkdir(outDir, { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-i', typeof input === 'string' ? input : 'pipe:0',
    '-map', '0:v:0?', '-map', '0:a:0?',
    ...(plan.videoCopy ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-g', '48', '-sc_threshold', '0']),
    ...(plan.audioCopy ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k', '-ac', '2']),
    '-sn', '-dn',
    '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'event', '-hls_flags', 'independent_segments+temp_file',
    '-hls_segment_filename', path.join(outDir, 'seg_%05d.ts'),
    path.join(outDir, 'index.m3u8'),
  ];
  const proc = spawn(config.FFMPEG_PATH, args, { stdio: [typeof input === 'string' ? 'ignore' : 'pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  if (typeof input !== 'string' && proc.stdin) {
    proc.stdin.on('error', () => {});
    input.on('error', (err) => { logger.warn({ err }, 'HLS input stream error'); proc.stdin?.end(); });
    input.pipe(proc.stdin);
  }
  proc.on('close', (code) => {
    if (code && code !== 255) logger.warn({ code, stderr }, 'FFmpeg HLS job exited with an error');
  });
  (proc as ChildProcess & { lastError?: () => string }).lastError = () => stderr;
  return proc;
}
