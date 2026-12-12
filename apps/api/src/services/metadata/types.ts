import type { ExternalProvider, MediaType, ReleaseStatus } from '@nexus/database';

/** Provider-agnostic representation produced by the TMDB and AniList adapters. */
export interface NormalizedMedia {
  /** Primary external ID. Null for titles known only through add-on specific IDs. */
  provider: ExternalProvider | null;
  externalId: string | null;
  otherIds?: Array<{ provider: ExternalProvider; externalId: string }>;
  type: MediaType;
  title: string;
  originalTitle?: string | null;
  alternativeTitles: string[];
  synopsis: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  trailerUrl?: string | null;
  releaseDate?: Date | null;
  runtimeMinutes?: number | null;
  contentRating?: string | null;
  communityRating?: number | null; // 0..10
  ratingCount?: number | null;
  popularity?: number | null;
  originalLanguage?: string | null;
  studios: string[];
  cast: Array<{ name: string; character?: string; profileUrl?: string | null }>;
  genres: string[];
  status: ReleaseStatus;
  seasons?: Array<{
    number: number;
    title: string;
    synopsis?: string;
    posterUrl?: string | null;
    airDate?: Date | null;
    episodes: Array<{ number: number; title: string; synopsis?: string; thumbnailUrl?: string | null; runtimeMinutes?: number | null; airDate?: Date | null }>;
  }>;
}
