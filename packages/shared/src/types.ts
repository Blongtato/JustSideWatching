import type {
  ActivityType, LibraryStatus, ListVisibility, MediaType, NotificationType, ReleaseStatus, ReportStatus,
  ReportTarget, SourceProvider, StreamStatus, Visibility, AddonHealth,
} from './constants.js';

export interface ApiSuccess<T> { data: T; meta?: PaginationMeta }
export interface ApiErrorBody {
  error: { code: string; message: string; details?: Array<{ path: string; message: string }> };
}
export interface PaginationMeta { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean }
export interface Paginated<T> { data: T[]; meta: PaginationMeta }

export type Role = 'USER' | 'ADMIN';

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isDemo?: boolean;
}

export interface CurrentUser extends UserSummary {
  email: string;
  role: Role;
  bio: string;
  bannerUrl: string | null;
  profileVisibility: Visibility;
  activityVisibility: Visibility;
  libraryVisibility: Visibility;
  autoplayNext: boolean;
  autoplayCountdown: number;
  preferredGenres: string[];
  createdAt: string;
}

export interface AuthResponse { user: CurrentUser; accessToken: string; csrfToken: string; expiresIn: number }

export interface Genre { id: number; slug: string; name: string }

export interface CastMember { name: string; character?: string; profileUrl?: string | null }

export interface MediaSummary {
  id: string;
  type: MediaType;
  title: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  releaseYear: number | null;
  communityRating: number;
  ratingCount: number;
  synopsis: string;
  genres: string[];
  runtimeMinutes: number | null;
  status: ReleaseStatus;
  isPlayable: boolean;
  isDemo: boolean;
}

export interface EpisodeDTO {
  id: string;
  seasonNumber: number;
  number: number;
  title: string;
  synopsis: string;
  thumbnailUrl: string | null;
  runtimeMinutes: number | null;
  airDate: string | null;
  isSpecial: boolean;
  isPlayable: boolean;
  /** Aired, no known source yet, but enabled add-on providers may have one (resolved on the watch page). */
  canCheckProviders: boolean;
  progress?: { positionSeconds: number; durationSeconds: number; completed: boolean } | null;
}

export interface SeasonDTO {
  id: string;
  number: number;
  title: string;
  synopsis: string;
  posterUrl: string | null;
  airDate: string | null;
  episodeCount: number;
}

/** Public, sanitized view of a playable source. Never includes the server-side locator. */
export interface PlaybackSourceDTO {
  id: string;
  provider: SourceProvider;
  label: string;
  quality: string | null;
  license: string;
  episodeId: string | null;
  subtitles: Array<{ lang: string; label: string }>;
  /** Characteristics shown before playback. Null/empty when unknown. */
  resolution: string | null;
  audioLanguages: string[];
  subtitleLanguages: string[];
  sizeBytes: number | null;
  /** e.g. "sub", "dub", "dual-audio" */
  variant: string | null;
  codec: string | null;
  hdr: boolean;
  seeders: number | null;
  /** Name of the add-on provider that supplied this source, or null for server-configured sources. */
  providerName: string | null;
  /** Other providers that returned the identical source (deduplicated). */
  alsoFrom: string[];
  /** Human-readable availability, e.g. "Ready", "Peer-to-peer", "Remote server". */
  availability: string;
}

/** Outcome of asking one add-on for sources. */
export interface ProviderResolutionDTO {
  providerId: string;
  name: string;
  status: 'ok' | 'empty' | 'error' | 'timeout' | 'skipped' | 'unsupported';
  sources: number;
  skipped: number;
  latencyMs: number | null;
  message: string | null;
}

export interface SourceResolutionDTO {
  sources: PlaybackSourceDTO[];
  providers: ProviderResolutionDTO[];
  /** True when at least one enabled provider can supply streams. */
  providersConfigured: boolean;
  resolvedAt: string;
}

export interface MediaDetail extends MediaSummary {
  originalTitle: string | null;
  alternativeTitles: string[];
  trailerUrl: string | null;
  releaseDate: string | null;
  contentRating: string | null;
  originalLanguage: string | null;
  studios: string[];
  cast: CastMember[];
  genreList: Genre[];
  externalIds: Array<{ provider: string; externalId: string }>;
  seasons: SeasonDTO[];
  sources: PlaybackSourceDTO[];
  /** True when enabled add-on providers may supply streams for this title (resolved via /media/:id/sources). */
  canCheckProviders: boolean;
  /** Average of ratings given by Nexus members (1–10). */
  memberRating: { average: number | null; count: number };
  userState?: UserMediaState | null;
}

export interface UserMediaState {
  libraryStatus: LibraryStatus | null;
  onWatchlist: boolean;
  isFavorite: boolean;
  rating: number | null;
  rewatchCount: number;
  progress: { episodeId: string | null; positionSeconds: number; durationSeconds: number; completed: boolean } | null;
  hasReviewed: boolean;
}

export interface LibraryEntryDTO {
  id: string;
  media: MediaSummary;
  status: LibraryStatus | null;
  onWatchlist: boolean;
  isFavorite: boolean;
  rating: number | null;
  episodesWatched: number;
  rewatchCount: number;
  startedAt: string | null;
  completedAt: string | null;
  notes: string;
  updatedAt: string;
}

export interface ContinueWatchingItem {
  media: MediaSummary;
  episode: { id: string; seasonNumber: number; number: number; title: string } | null;
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: string;
}

export interface HistoryItem {
  id: string;
  media: MediaSummary;
  episode: { id: string; seasonNumber: number; number: number; title: string } | null;
  watchedAt: string;
  secondsWatched: number;
  completed: boolean;
  isRewatch: boolean;
}

export interface ReviewDTO {
  id: string;
  author: UserSummary;
  media: Pick<MediaSummary, 'id' | 'title' | 'posterUrl' | 'type' | 'releaseYear'>;
  title: string;
  body: string;
  containsSpoilers: boolean;
  score: number | null;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommentDTO { id: string; author: UserSummary; body: string; createdAt: string }

export interface ListDTO {
  id: string;
  owner: UserSummary;
  title: string;
  description: string;
  visibility: ListVisibility;
  itemCount: number;
  previewPosters: string[];
  createdAt: string;
  updatedAt: string;
}
export interface ListDetailDTO extends ListDTO { items: Array<{ media: MediaSummary; note: string; addedAt: string }> }

export interface ActivityDTO {
  id: string;
  type: ActivityType;
  user: UserSummary;
  media: Pick<MediaSummary, 'id' | 'title' | 'posterUrl' | 'type' | 'releaseYear'> | null;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  actor: UserSummary | null;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface UserStats {
  totalTitlesWatched: number;
  moviesCompleted: number;
  animeCompleted: number;
  tvCompleted: number;
  episodesWatched: number;
  totalWatchMinutes: number;
  favoriteGenres: Array<{ name: string; count: number }>;
  averageRating: number | null;
  ratingsCount: number;
  reviewsCount: number;
}

export interface ProfileDTO {
  user: UserSummary;
  bio: string;
  bannerUrl: string | null;
  joinedAt: string;
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  followsYou: boolean;
  isBlocked: boolean;
  isSelf: boolean;
  canViewProfile: boolean;
  canViewLibrary: boolean;
  canViewActivity: boolean;
  stats: UserStats | null;
}

export interface StreamSessionDTO {
  id: string;
  sourceId: string;
  provider: SourceProvider;
  status: StreamStatus;
  /** "direct" streams via HTTP byte ranges, "hls" via a generated playlist. */
  mode: 'direct' | 'hls';
  playbackUrl: string | null;
  mimeType: string | null;
  /** 0..1 fraction of the selected file available locally (torrents) or 1 for local/http. */
  progress: number;
  peers: number;
  downloadSpeed: number;
  bufferedSeconds: number | null;
  message: string | null;
  subtitles: Array<{ lang: string; label: string; url: string }>;
}

export interface ReportDTO {
  id: string;
  reporter: UserSummary;
  targetType: ReportTarget;
  targetId: string;
  reason: string;
  details: string;
  status: ReportStatus;
  createdAt: string;
  target: Record<string, unknown> | null;
}

export interface HomeFeed {
  hero: MediaSummary[];
  continueWatching: ContinueWatchingItem[];
  rows: Array<{ key: string; title: string; items: MediaSummary[]; reason?: string }>;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  uptimeSeconds: number;
  version: string;
  checks: Record<string, { ok: boolean; detail?: string }>;
}

// ─────────────── Add-on providers ───────────────

export interface AddonPermissions {
  catalog: boolean;
  meta: boolean;
  stream: boolean;
  subtitles: boolean;
  streamKinds: Array<'HTTP' | 'HLS' | 'TORRENT'>;
  /** Accept stream URLs on any public host; problems are handled through member reports. */
  anyStreamHost: boolean;
  /** Hosts that HTTP/HLS/subtitle URLs returned by this add-on may point at (supports *.example.org). */
  streamHosts: string[];
  /** Only administrators see sources from this provider (for testing a new provider). */
  adminOnly: boolean;
}

export interface AddonSettings {
  timeoutMs: number;
  cacheMinutes: number;
  streamCacheMinutes: number;
  disabledCatalogs: string[];
}

export interface AddonCatalogDTO {
  providerId: string;
  providerName: string;
  type: string;
  id: string;
  name: string;
  searchable: boolean;
  /** Required extras cannot be browsed without a value (e.g. search-only catalogs). */
  requiresExtra: boolean;
  /** The catalog only works with a genre/option selected (e.g. Cinemeta's "New" catalogs need a year). */
  genreRequired: boolean;
  genres: string[];
}

export interface AddonProviderDTO {
  id: string;
  addonId: string;
  name: string;
  description: string;
  version: string;
  manifestUrl: string;
  logoUrl: string | null;
  types: string[];
  resources: string[];
  idPrefixes: string[];
  catalogs: Array<{ type: string; id: string; name: string; enabled: boolean }>;
  enabled: boolean;
  priority: number;
  settings: AddonSettings;
  permissions: AddonPermissions;
  license: string;
  isDemo: boolean;
  /** Credential values are never returned; only which keys are set. */
  credentials: { pathConfig: boolean; headerNames: string[] };
  flags: { p2p: boolean; adult: boolean; configurable: boolean; configurationRequired: boolean };
  health: AddonHealth;
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  failureCount: number;
  sourceCount: number;
  /** Open member reports against this provider's sources. */
  openReports: number;
  createdAt: string;
}

export interface AddonManifestPreviewDTO {
  manifestUrl: string;
  addonId: string;
  name: string;
  description: string;
  version: string;
  logoUrl: string | null;
  types: string[];
  resources: string[];
  idPrefixes: string[];
  catalogs: Array<{ type: string; id: string; name: string }>;
  flags: AddonProviderDTO['flags'];
  warnings: string[];
  alreadyInstalled: boolean;
}

/** A catalog entry from an add-on. localId is set once the title exists in the local catalog. */
export interface AddonMetaPreviewDTO {
  providerId: string;
  providerName: string;
  stremioId: string;
  type: string;
  name: string;
  poster: string | null;
  releaseInfo: string | null;
  description: string | null;
  genres: string[];
  localId: string | null;
}

export interface AddonTestResultDTO {
  ok: boolean;
  health: AddonHealth;
  latencyMs: number | null;
  message: string | null;
  manifestVersion: string | null;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

/** A title from a live TMDB / AniList search (not necessarily in the local catalog). */
export interface MetadataSearchResult {
  id: string;
  title: string;
  year: number | null;
  mediaType: 'movie' | 'tv' | 'anime';
  posterUrl: string | null;
  /** TMDB search results carry no IMDb ID; it is filled in by the details endpoint. */
  externalIds: { tmdbId: string | null; imdbId: string | null; anilistId: string | null };
}

export interface MetadataDetails extends MetadataSearchResult {
  originalTitle: string | null;
  synopsis: string;
  backdropUrl: string | null;
  trailerUrl: string | null;
  genres: string[];
  status: string;
  releaseDate: string | null;
  runtimeMinutes: number | null;
  contentRating: string | null;
  episodeCount: number;
  seasons: Array<{
    number: number;
    title: string;
    airDate: string | null;
    episodeCount: number;
    episodes: Array<{ number: number; title: string; synopsis: string; runtimeMinutes: number | null; airDate: string | null }>;
  }>;
}

export type WatchOffer = 'stream' | 'free' | 'ads' | 'rent' | 'buy';
export interface WatchService { name: string; logoUrl: string | null; offer: WatchOffer }
/** Where a title can be watched legally in one country. */
export interface WatchOptions {
  country: string;
  /** False when the title could not be identified on TMDB, so availability is unknown. */
  matched: boolean;
  /** Countries that have any listing for this title. */
  countries: string[];
  /** TMDB page with links to each service. */
  link: string | null;
  services: WatchService[];
}
