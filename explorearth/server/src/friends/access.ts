import { prisma } from '../db.js';

export async function hasAcceptedFriendship(userId: string, peerId: string): Promise<boolean> {
  if (userId === peerId) return false;
  const blocked = await hasBlockedEitherWay(userId, peerId);
  if (blocked) return false;
  const [leftUserId, rightUserId] = [userId, peerId].sort();
  const friendship = await prisma.friendship.findUnique({
    where: { leftUserId_rightUserId: { leftUserId, rightUserId } },
    select: { status: true }
  });
  return friendship?.status === 'ACCEPTED';
}

export async function hasBlockedEitherWay(userId: string, peerId: string): Promise<boolean> {
  if (userId === peerId) return false;
  return Boolean(await prisma.blockedUser.findFirst({
    where: {
      OR: [
        { blockerId: userId, blockedId: peerId },
        { blockerId: peerId, blockedId: userId }
      ]
    },
    select: { blockerId: true }
  }));
}
