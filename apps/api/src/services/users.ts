import { prisma, type Prisma } from '@nexus/database';
import type { CurrentUser } from '@nexus/shared';
import { notFound } from '../lib/errors.js';

export const currentUserSelect = {
  id: true, email: true, username: true, role: true, isDemo: true, createdAt: true, profile: true,
} satisfies Prisma.UserSelect;

type CurrentUserRow = Prisma.UserGetPayload<{ select: typeof currentUserSelect }>;

export function toCurrentUser(u: CurrentUserRow): CurrentUser {
  const p = u.profile;
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    role: u.role,
    isDemo: u.isDemo,
    displayName: p?.displayName ?? u.username,
    avatarUrl: p?.avatarUrl ?? null,
    bannerUrl: p?.bannerUrl ?? null,
    bio: p?.bio ?? '',
    profileVisibility: p?.profileVisibility ?? 'PUBLIC',
    activityVisibility: p?.activityVisibility ?? 'PUBLIC',
    libraryVisibility: p?.libraryVisibility ?? 'PUBLIC',
    autoplayNext: p?.autoplayNext ?? true,
    autoplayCountdown: p?.autoplayCountdown ?? 10,
    preferredGenres: p?.preferredGenres ?? [],
    createdAt: u.createdAt.toISOString(),
  };
}

export async function getCurrentUser(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUnique({ where: { id }, select: currentUserSelect });
  if (!u) throw notFound('User');
  return toCurrentUser(u);
}
