import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import mime from 'mime-types';
import type { MediaSource } from '@nexus/database';
import { config } from '../lib/config.js';
import type { AuthorizationResult, ByteRange, MediaSourceProvider, ProviderSessionStatus, SourceMetadata, SourceSearchResult } from './types.js';
import { VIDEO_EXTENSIONS } from './types.js';

/**
 * Resolves a library-relative path inside MEDIA_ROOT, rejecting traversal ("..", absolute paths)
 * and symlinks that escape the root.
 */
export async function resolveInsideRoot(root: string, relative: string): Promise<string> {
  if (!relative || relative.includes('\0') || path.isAbsolute(relative) || /^[a-zA-Z]:/.test(relative)) throw new Error('Invalid media path');
  const rootReal = await realpath(path.resolve(root));
  const candidate = path.resolve(rootReal, relative);
  if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) throw new Error('Path escapes the media root');
  const real = await realpath(candidate);
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw new Error('Path escapes the media root');
  return real;
}

export class LocalMediaProvider implements MediaSourceProvider {
  readonly kind = 'LOCAL' as const;
  private sessions = new Map<string, { file: string; size: number }>();

  constructor(private root = config.MEDIA_ROOT) {}

  async search(query: string): Promise<SourceSearchResult[]> {
    const q = query.trim().toLowerCase();
    const out: SourceSearchResult[] = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 4 || out.length >= 200) return;
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full, depth + 1);
        else if (e.isFile() && VIDEO_EXTENSIONS.has(path.extname(e.name).toLowerCase())) {
          const rel = path.relative(this.root, full);
          if (!q || rel.toLowerCase().includes(q)) out.push({ provider: 'LOCAL', name: e.name, locator: rel, size: (await stat(full)).size });
        }
      }
    };
    await walk(path.resolve(this.root), 0);
    return out;
  }

  async validateAuthorization(source: MediaSource): Promise<AuthorizationResult> {
    try {
      const file = await resolveInsideRoot(this.root, source.locator);
      if (!VIDEO_EXTENSIONS.has(path.extname(file).toLowerCase())) return { ok: false, reason: 'Unsupported file type' };
      const s = await stat(file);
      if (!s.isFile()) return { ok: false, reason: 'Not a file' };
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: (e as Error).message.includes('ENOENT') ? 'Media file is missing' : (e as Error).message };
    }
  }

  async getMetadata(source: MediaSource): Promise<SourceMetadata> {
    const file = await resolveInsideRoot(this.root, source.locator);
    const s = await stat(file);
    return { fileName: path.basename(file), size: s.size, mimeType: source.mimeType || mime.lookup(file) || 'application/octet-stream' };
  }

  async startSession(sessionId: string, source: MediaSource): Promise<SourceMetadata> {
    const meta = await this.getMetadata(source);
    this.sessions.set(sessionId, { file: await resolveInsideRoot(this.root, source.locator), size: meta.size });
    return meta;
  }

  /** Absolute path for FFmpeg (local files can be read directly and seeked). */
  filePath(sessionId: string): string | null {
    return this.sessions.get(sessionId)?.file ?? null;
  }

  getStatus(sessionId: string): ProviderSessionStatus {
    const s = this.sessions.get(sessionId);
    if (!s) return { status: 'STOPPED', progress: 0, peers: 0, downloadSpeed: 0, contiguousBytes: 0 };
    return { status: 'READY', progress: 1, peers: 0, downloadSpeed: 0, contiguousBytes: s.size };
  }

  async createReadStream(sessionId: string, range: ByteRange): Promise<Readable> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    return createReadStream(s.file, { start: range.start, end: range.end });
  }

  async stopSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }
}
