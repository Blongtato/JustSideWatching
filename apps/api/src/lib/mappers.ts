import type { Prisma } from '@nexus/database';
import type { MediaSummary, UserSummary } from '@nexus/shared';

export const mediaSummaryInclude = {
  genres: { include: { genre: true } },
  _count: { select: { sources: { where: { isEnabled: true } } } },
} satisfies Prisma.MediaInclude;

export type MediaWithSummary = Prisma.MediaGetPayload<{ include: typeof mediaSummaryInclude }>;

export function toMediaSummary(m: MediaWithSummary): MediaSummary {
  return {
    id: m.id,
    type: m.type,
    title: m.title,
    posterUrl: m.posterUrl,
    backdropUrl: m.backdropUrl,
    releaseYear: m.releaseYear,
    communityRating: Math.round(m.communityRating * 10) / 10,
    ratingCount: m.ratingCount,
    synopsis: m.synopsis,
    genres: m.genres.map((g) => g.genre.name),
    runtimeMinutes: m.runtimeMinutes,
    status: m.status,
    isPlayable: m._count.sources > 0,
    isDemo: m.isDemo,
  };
}

export const mediaMiniSelect = { id: true, title: true, posterUrl: true, type: true, releaseYear: true } satisfies Prisma.MediaSelect;

export const userSummarySelect = {
  id: true,
  username: true,
  isDemo: true,
  profile: { select: { displayName: true, avatarUrl: true } },
} satisfies Prisma.UserSelect;

export type UserWithSummary = Prisma.UserGetPayload<{ select: typeof userSummarySelect }>;

export function toUserSummary(u: UserWithSummary): UserSummary {
  return {
    id: u.id,
    username: u.username,
    displayName: u.profile?.displayName ?? u.username,
    avatarUrl: u.profile?.avatarUrl ?? null,
    isDemo: u.isDemo,
  };
}

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
