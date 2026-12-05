import { Router } from 'express';
import { Prisma } from '../../prisma/generated/client/client.js';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrf } from '../auth/csrf.js';
import { prisma } from '../db.js';
import { userRoom, type ChatSocketServer } from '../chat/socket.js';
import { usernameSchema } from '../chat/validation.js';
import { hasBlockedEitherWay } from './access.js';
import { friendSearchSchema, friendshipIdSchema } from './validation.js';

const friendshipInclude = {
  leftUser: {
    select: {
      id: true,
      username: true,
      displayName: true,
      profile: { select: { avatarContentType: true, updatedAt: true } }
    }
  },
  rightUser: {
    select: {
      id: true,
      username: true,
      displayName: true,
      profile: { select: { avatarContentType: true, updatedAt: true } }
    }
  }
};

function serializePeer(user: {
  id: string;
  username: string;
  displayName: string;
  profile?: { avatarContentType: string | null; updatedAt: Date } | null;
}) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.profile?.avatarContentType
      ? `/api/profiles/${encodeURIComponent(user.id)}/avatar?v=${user.profile.updatedAt.getTime()}`
      : null
  };
}

function otherUser(friendship: {
  leftUserId: string;
  leftUser: Parameters<typeof serializePeer>[0];
  rightUser: Parameters<typeof serializePeer>[0];
}, userId: string) {
  return serializePeer(friendship.leftUserId === userId ? friendship.rightUser : friendship.leftUser);
}

function serializeRequest(friendship: {
  id: string;
  leftUserId: string;
  leftUser: Parameters<typeof serializePeer>[0];
  rightUser: Parameters<typeof serializePeer>[0];
  createdAt: Date;
}, userId: string) {
  return {
    id: friendship.id,
    user: otherUser(friendship, userId),
    createdAt: friendship.createdAt.toISOString()
  };
}

function emitUpdated(io: ChatSocketServer, ...userIds: string[]) {
  for (const userId of new Set(userIds)) io.to(userRoom(userId)).emit('friends:updated');
}

export function createFriendsRouter(io: ChatSocketServer) {
  const router = Router();
  router.use(requireAuth);

  router.get('/search', async (request, response) => {
    const userId = request.authUser?.id;
    const parsed = friendSearchSchema.safeParse(request.query.q);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: 'Search with at least two characters.' });
      return;
    }

    const users = await prisma.user.findMany({
      where: {
        id: { not: userId },
        OR: [
          { username: { contains: parsed.data.toLowerCase() } },
          { displayName: { contains: parsed.data, mode: 'insensitive' } }
        ]
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        profile: { select: { avatarContentType: true, updatedAt: true } }
      },
      orderBy: { username: 'asc' },
      take: 10
    });
    const pairs = users.map((user) => {
      const [leftUserId, rightUserId] = [userId, user.id].sort();
      return { leftUserId, rightUserId };
    });
    const [relations, blockedRelations] = pairs.length > 0
      ? await prisma.friendship.findMany({
          where: { OR: pairs },
          select: { id: true, leftUserId: true, rightUserId: true, requestedById: true, status: true }
        }).then(async (found) => [
          found,
          await prisma.blockedUser.findMany({
            where: {
              OR: pairs.flatMap(({ leftUserId, rightUserId }) => [
                { blockerId: leftUserId, blockedId: rightUserId },
                { blockerId: rightUserId, blockedId: leftUserId }
              ])
            },
            select: { blockerId: true, blockedId: true }
          })
        ] as const)
      : [[], []] as const;
    const blockedPeerIds = new Set(
      blockedRelations.flatMap((relation) => (
        relation.blockerId === userId ? [relation.blockedId] : [relation.blockerId]
      ))
    );
    const relationByPeerId = new Map(
      relations.map((relation) => [
        relation.leftUserId === userId ? relation.rightUserId : relation.leftUserId,
        relation
      ])
    );

    response.json({
      results: users.filter((user) => !blockedPeerIds.has(user.id)).map((user) => {
        const relation = relationByPeerId.get(user.id);
        const relationship = !relation
          ? 'none'
          : relation.status === 'ACCEPTED'
            ? 'friends'
            : relation.requestedById === userId
              ? 'outgoing'
              : 'incoming';
        return { user: serializePeer(user), relationship, requestId: relation?.id ?? null };
      })
    });
  });

  router.get('/blocked', async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const blocks = await prisma.blockedUser.findMany({
      where: { blockerId: userId },
      include: { blocked: { select: { id: true, username: true, displayName: true } } },
      orderBy: { createdAt: 'desc' }
    });
    response.json({ users: blocks.map(({ blocked }) => blocked) });
  });

  router.get('/', async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const relations = await prisma.friendship.findMany({
      where: { OR: [{ leftUserId: userId }, { rightUserId: userId }] },
      include: friendshipInclude,
      orderBy: { createdAt: 'desc' }
    });

    response.json({
      friends: relations
        .filter((friendship) => friendship.status === 'ACCEPTED')
        .map((friendship) => otherUser(friendship, userId)),
      incomingRequests: relations
        .filter((friendship) => friendship.status === 'PENDING' && friendship.requestedById !== userId)
        .map((friendship) => serializeRequest(friendship, userId)),
      outgoingRequests: relations
        .filter((friendship) => friendship.status === 'PENDING' && friendship.requestedById === userId)
        .map((friendship) => serializeRequest(friendship, userId))
    });
  });

  router.post('/requests', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsed = usernameSchema.safeParse(request.body?.username);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: 'Enter a valid username.' });
      return;
    }

    const peer = await prisma.user.findUnique({
      where: { username: parsed.data },
      select: { id: true }
    });
    if (!peer) {
      response.status(404).json({ error: 'No account found with that username.' });
      return;
    }
    if (peer.id === userId) {
      response.status(400).json({ error: 'You cannot add yourself as a friend.' });
      return;
    }
    if (await hasBlockedEitherWay(userId, peer.id)) {
      response.status(403).json({ error: 'A friend request cannot be sent to this account.' });
      return;
    }

    const [leftUserId, rightUserId] = [userId, peer.id].sort();
    const existing = await prisma.friendship.findUnique({
      where: { leftUserId_rightUserId: { leftUserId, rightUserId } }
    });
    if (existing) {
      const message = existing.status === 'ACCEPTED'
        ? 'You are already friends.'
        : existing.requestedById === userId
          ? 'Your friend request is already pending.'
          : 'This person has already sent you a request. Accept it from incoming requests.';
      response.status(409).json({ error: message });
      return;
    }

    try {
      const friendship = await prisma.friendship.create({
        data: { leftUserId, rightUserId, requestedById: userId },
        include: friendshipInclude
      });
      emitUpdated(io, peer.id);
      response.status(201).json({ request: serializeRequest(friendship, userId) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        response.status(409).json({ error: 'A friend request already exists for this account.' });
        return;
      }
      throw error;
    }
  });

  router.post('/requests/:requestId/accept', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = friendshipIdSchema.safeParse(request.params.requestId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid friend request.' });
      return;
    }

    const result = await prisma.friendship.updateMany({
      where: {
        id: parsedId.data,
        status: 'PENDING',
        requestedById: { not: userId },
        OR: [{ leftUserId: userId }, { rightUserId: userId }]
      },
      data: { status: 'ACCEPTED' }
    });
    if (result.count !== 1) {
      response.status(404).json({ error: 'Incoming friend request not found.' });
      return;
    }

    const friendship = await prisma.friendship.findUniqueOrThrow({
      where: { id: parsedId.data },
      include: friendshipInclude
    });
    emitUpdated(io, friendship.leftUserId, friendship.rightUserId);
    response.json({ friend: otherUser(friendship, userId) });
  });

  router.delete('/requests/:requestId', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = friendshipIdSchema.safeParse(request.params.requestId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid friend request.' });
      return;
    }

    const pending = await prisma.friendship.findUnique({
      where: { id: parsedId.data },
      select: {
        leftUserId: true,
        rightUserId: true,
        status: true
      }
    });
    if (
      !pending
      || pending.status !== 'PENDING'
      || (pending.leftUserId !== userId && pending.rightUserId !== userId)
    ) {
      response.status(404).json({ error: 'Pending friend request not found.' });
      return;
    }

    const result = await prisma.friendship.deleteMany({
      where: {
        id: parsedId.data,
        status: 'PENDING',
        OR: [{ leftUserId: userId }, { rightUserId: userId }]
      }
    });
    if (result.count !== 1) {
      response.status(404).json({ error: 'Pending friend request not found.' });
      return;
    }

    emitUpdated(io, pending.leftUserId, pending.rightUserId);
    response.status(204).end();
  });

  router.delete('/:peerId', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedPeerId = friendshipIdSchema.safeParse(request.params.peerId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedPeerId.success || parsedPeerId.data === userId) {
      response.status(400).json({ error: 'Invalid friend.' });
      return;
    }

    const [leftUserId, rightUserId] = [userId, parsedPeerId.data].sort();
    const result = await prisma.friendship.deleteMany({
      where: {
        leftUserId,
        rightUserId,
        status: 'ACCEPTED'
      }
    });
    if (result.count !== 1) {
      response.status(404).json({ error: 'Friend not found.' });
      return;
    }
    emitUpdated(io, userId, parsedPeerId.data);
    response.status(204).end();
  });

  router.post('/:peerId/block', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedPeerId = friendshipIdSchema.safeParse(request.params.peerId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedPeerId.success || parsedPeerId.data === userId) {
      response.status(400).json({ error: 'Invalid account.' });
      return;
    }

    const peerExists = await prisma.user.findUnique({
      where: { id: parsedPeerId.data },
      select: { id: true }
    });
    if (!peerExists) {
      response.status(404).json({ error: 'Account not found.' });
      return;
    }

    await prisma.$transaction(async (transaction) => {
      await transaction.blockedUser.upsert({
        where: {
          blockerId_blockedId: { blockerId: userId, blockedId: parsedPeerId.data }
        },
        create: { blockerId: userId, blockedId: parsedPeerId.data },
        update: {}
      });
      const [leftUserId, rightUserId] = [userId, parsedPeerId.data].sort();
      await transaction.friendship.deleteMany({ where: { leftUserId, rightUserId } });
    });
    emitUpdated(io, userId, parsedPeerId.data);
    response.status(204).end();
  });

  router.delete('/:peerId/block', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedPeerId = friendshipIdSchema.safeParse(request.params.peerId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedPeerId.success || parsedPeerId.data === userId) {
      response.status(400).json({ error: 'Invalid account.' });
      return;
    }

    const result = await prisma.blockedUser.deleteMany({
      where: { blockerId: userId, blockedId: parsedPeerId.data }
    });
    if (result.count === 0) {
      response.status(404).json({ error: 'Blocked account not found.' });
      return;
    }
    emitUpdated(io, userId, parsedPeerId.data);
    response.status(204).end();
  });

  return router;
}
