import type {
  ActivityType, LibraryStatus, ListVisibility, MediaType, NotificationType, ReleaseStatus, ReportStatus,
  ReportTarget, SourceProvider, StreamStatus, Visibility,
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
