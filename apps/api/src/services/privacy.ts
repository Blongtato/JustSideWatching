import { prisma, type Visibility } from '@nexus/database';

export interface Relationship {
  isSelf: boolean;
  viewerFollowsTarget: boolean;
  targetFollowsViewer: boolean;
  blocked: boolean; // either direction
  viewerBlockedTarget: boolean;
  isAdmin: boolean;
}

export async function getRelationship(viewer: { id: string; role?: string } | undefined, targetId: string): Promise<Relationship> {
  if (!viewer) return { isSelf: false, viewerFollowsTarget: false, targetFollowsViewer: false, blocked: false, viewerBlockedTarget: false, isAdmin: false };
  if (viewer.id === targetId) return { isSelf: true, viewerFollowsTarget: false, targetFollowsViewer: false, blocked: false, viewerBlockedTarget: false, isAdmin: viewer.role === 'ADMIN' };
  const [follows, followedBy, blocks] = await Promise.all([
    prisma.follow.findUnique({ where: { followerId_followingId: { followerId: viewer.id, followingId: targetId } } }),
    prisma.follow.findUnique({ where: { followerId_followingId: { followerId: targetId, followingId: viewer.id } } }),
    prisma.block.findMany({ where: { OR: [{ blockerId: viewer.id, blockedId: targetId }, { blockerId: targetId, blockedId: viewer.id }] } }),
  ]);
  return {
    isSelf: false,
    viewerFollowsTarget: !!follows,
    targetFollowsViewer: !!followedBy,
    blocked: blocks.length > 0,
    viewerBlockedTarget: blocks.some((b) => b.blockerId === viewer.id),
    isAdmin: viewer.role === 'ADMIN',
  };
}

/** Central visibility rule used by every endpoint that exposes another user's data. */
export function canView(visibility: Visibility, rel: Relationship): boolean {
  if (rel.isSelf || rel.isAdmin) return true;
  if (rel.blocked) return false;
  if (visibility === 'PUBLIC') return true;
  if (visibility === 'FOLLOWERS') return rel.viewerFollowsTarget;
  return false;
}

/** IDs of users the viewer must not see content from (blocked in either direction). */
export async function hiddenUserIds(viewerId: string | undefined): Promise<string[]> {
  if (!viewerId) return [];
  const blocks = await prisma.block.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] } });
  return blocks.map((b) => (b.blockerId === viewerId ? b.blockedId : b.blockerId));
}

/**
 * Prisma filter for users whose `field` visibility allows the viewer to see it.
 * Used for feeds and lists that span many users at once.
 */
export function visibleToViewerWhere(viewerId: string | undefined, field: 'activityVisibility' | 'libraryVisibility' | 'profileVisibility') {
  if (!viewerId) return { profile: { [field]: 'PUBLIC' as const } };
  return {
    OR: [
      { id: viewerId },
      { profile: { [field]: 'PUBLIC' as const } },
      { profile: { [field]: 'FOLLOWERS' as const }, followers: { some: { followerId: viewerId } } },
    ],
  };
}
