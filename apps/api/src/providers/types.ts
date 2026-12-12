import type { Readable } from 'node:stream';
import type { MediaSource } from '@nexus/database';
import type { SourceProvider, StreamStatus } from '@nexus/shared';

export interface SourceSearchResult {
  provider: SourceProvider;
  name: string;
  /** Server-side locator. Only returned to administrators. */
  locator: string;
  license?: string;
  filePath?: string | null;
  size?: number;
}

export interface SourceMetadata {
  fileName: string;
  size: number;
  mimeType: string;
  /** Files inside a multi-file source (torrents). */
  files?: Array<{ path: string; size: number }>;
}

export interface ProviderSessionStatus {
  status: StreamStatus;
  /** 0..1 fraction of the selected file available locally. */
  progress: number;
  peers: number;
  downloadSpeed: number;
  /** Bytes available contiguously from the start of the file. */
  contiguousBytes: number;
  message?: string;
}

export interface AuthorizationResult { ok: boolean; reason?: string }

export interface ByteRange { start: number; end: number }

/**
 * Contract every playback backend implements. Discovery (catalog metadata) is entirely separate:
 * a provider only knows how to validate, open and stream a configured MediaSource row.
 */
export interface MediaSourceProvider {
  readonly kind: SourceProvider;
  /** Searches the provider's configured, authorized sources (admin use). */
  search(query: string): Promise<SourceSearchResult[]>;
  /** Checks that a source is permitted by server policy before anything is fetched. */
  validateAuthorization(source: MediaSource): Promise<AuthorizationResult>;
  /** Resolves a source to concrete file metadata. */
  getMetadata(source: MediaSource): Promise<SourceMetadata>;
  /** Prepares a streaming session (e.g. joins a swarm). Resolves once the file is addressable. */
  startSession(sessionId: string, source: MediaSource): Promise<SourceMetadata>;
  getStatus(sessionId: string): ProviderSessionStatus;
  /** Opens a byte range of the session's file. Waits for data if it is still downloading. */
  createReadStream(sessionId: string, range: ByteRange): Promise<Readable>;
  stopSession(sessionId: string): Promise<void>;
  /** Releases all resources (used on shutdown). */
  shutdown?(): Promise<void>;
}

export const VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.avi', '.ogv', '.ts', '.m2ts', '.mpg', '.mpeg', '.wmv', '.flv']);
