export const MEDIA_TYPES = ['MOVIE', 'TV', 'ANIME_SERIES', 'ANIME_FILM'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export const MEDIA_TYPE_LABELS: Record<MediaType, string> = {
  MOVIE: 'Movie',
  TV: 'TV Series',
  ANIME_SERIES: 'Anime Series',
  ANIME_FILM: 'Anime Film',
};

export const SERIES_TYPES: readonly MediaType[] = ['TV', 'ANIME_SERIES'];
export const isSeriesType = (t: MediaType) => SERIES_TYPES.includes(t);

export const RELEASE_STATUSES = ['RELEASED', 'AIRING', 'UPCOMING', 'ENDED', 'CANCELED'] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

export const LIBRARY_STATUSES = ['PLAN_TO_WATCH', 'WATCHING', 'COMPLETED', 'ON_HOLD', 'DROPPED'] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
export const LIBRARY_STATUS_LABELS: Record<LibraryStatus, string> = {
  PLAN_TO_WATCH: 'Plan to Watch',
  WATCHING: 'Currently Watching',
  COMPLETED: 'Completed',
  ON_HOLD: 'On Hold',
  DROPPED: 'Dropped',
};

export const VISIBILITIES = ['PUBLIC', 'FOLLOWERS', 'PRIVATE'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const LIST_VISIBILITIES = ['PUBLIC', 'PRIVATE'] as const;
export type ListVisibility = (typeof LIST_VISIBILITIES)[number];

export const SOURCE_PROVIDERS = ['LOCAL', 'HTTP', 'TORRENT', 'HLS'] as const;
export type SourceProvider = (typeof SOURCE_PROVIDERS)[number];

export const STREAM_STATUSES = ['STARTING', 'BUFFERING', 'READY', 'STOPPED', 'ERROR', 'EXPIRED'] as const;
export type StreamStatus = (typeof STREAM_STATUSES)[number];

export const ACTIVITY_TYPES = ['STARTED_WATCHING', 'COMPLETED', 'RATED', 'REVIEWED', 'CREATED_LIST', 'ADDED_TO_LIST'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const NOTIFICATION_TYPES = ['NEW_FOLLOWER', 'REVIEW_LIKE', 'REVIEW_COMMENT', 'NEW_EPISODE', 'SOCIAL', 'SYSTEM'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const REPORT_TARGETS = ['USER', 'REVIEW', 'COMMENT', 'LIST', 'SOURCE'] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

/** Reasons members can give when reporting a playback source. */
export const SOURCE_REPORT_REASONS = ['Does not play', 'Wrong title or episode', 'Wrong language or subtitles', 'Poor or mislabeled quality', 'Unauthorized or infringing content', 'Harmful or malicious', 'Other'] as const;

export const REPORT_STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const SEARCH_SORTS = ['relevance', 'popularity', 'recent', 'rating', 'title'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** A title counts as completed once this fraction of its duration has been watched. */
export const COMPLETION_THRESHOLD = 0.9;
/** How often the player persists progress, in milliseconds. */
export const PROGRESS_SAVE_INTERVAL_MS = 10_000;
export const MAX_PAGE_SIZE = 60;

export const ADDON_HEALTH = ['UNKNOWN', 'HEALTHY', 'DEGRADED', 'DOWN'] as const;
export type AddonHealth = (typeof ADDON_HEALTH)[number];

/** Resources defined by the Stremio add-on protocol that Just Side Watching consumes. */
export const ADDON_RESOURCES = ['catalog', 'meta', 'stream', 'subtitles'] as const;
export type AddonResource = (typeof ADDON_RESOURCES)[number];

/** Stream kinds an add-on can be permitted to supply. */
export const ADDON_STREAM_KINDS = ['HTTP', 'HLS', 'TORRENT'] as const;
export type AddonStreamKind = (typeof ADDON_STREAM_KINDS)[number];
