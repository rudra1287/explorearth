import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { requireCsrf } from '../auth/csrf.js';
import { requireAuth, SESSION_COOKIE } from '../auth/require-auth.js';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { userRoom, type ChatSocketServer } from '../chat/socket.js';
import { accountDeleteSchema, passwordChangeSchema, sessionIdSchema } from './validation.js';

export function createAccountRouter(io: ChatSocketServer) {
  const router = Router();
  router.use(requireAuth);

  router.get('/sessions', async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const sessions = await prisma.session.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
      select: { id: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' }
    });
    response.json({
      sessions: sessions.map((session) => ({
        id: session.id,
        createdAt: session.createdAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
        current: session.id === request.authSessionId
      }))
    });
  });

  router.delete('/sessions/:sessionId', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = sessionIdSchema.safeParse(request.params.sessionId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid session.' });
      return;
    }
    if (parsedId.data === request.authSessionId) {
      response.status(400).json({ error: 'Use Sign out to end the current session.' });
      return;
    }
    const result = await prisma.session.deleteMany({
      where: { id: parsedId.data, userId }
    });
    if (result.count !== 1) {
      response.status(404).json({ error: 'Session not found.' });
      return;
    }
    response.status(204).end();
  });

  router.post('/password', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsed = passwordChangeSchema.safeParse(request.body);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: 'Use a new password with 12–72 characters.' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true }
    });
    if (!user || !await bcrypt.compare(parsed.data.currentPassword, user.passwordHash)) {
      response.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (await bcrypt.compare(parsed.data.newPassword, user.passwordHash)) {
      response.status(400).json({ error: 'Choose a password different from your current one.' });
      return;
    }
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 12) }
      }),
      prisma.session.deleteMany({
        where: { userId, id: { not: request.authSessionId } }
      })
    ]);
    response.status(204).end();
  });

  router.delete('/', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsed = accountDeleteSchema.safeParse(request.body);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: 'Enter your password to delete this account.' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true }
    });
    if (!user || !await bcrypt.compare(parsed.data.password, user.passwordHash)) {
      response.status(403).json({ error: 'Password is incorrect.' });
      return;
    }

    const [conversations, friendships] = await Promise.all([
      prisma.conversation.findMany({
        where: { members: { some: { userId } } },
        select: {
          id: true,
          members: { where: { userId: { not: userId } }, select: { userId: true } }
        }
      }),
      prisma.friendship.findMany({
        where: { OR: [{ leftUserId: userId }, { rightUserId: userId }] },
        select: { leftUserId: true, rightUserId: true }
      })
    ]);

    await prisma.$transaction(async (transaction) => {
      if (conversations.length > 0) {
        await transaction.conversation.deleteMany({
          where: { id: { in: conversations.map((conversation) => conversation.id) } }
        });
      }
      await transaction.user.delete({ where: { id: userId } });
    });

    for (const conversation of conversations) {
      for (const member of conversation.members) {
        io.to(userRoom(member.userId)).emit('conversation:deleted', { conversationId: conversation.id });
      }
    }
    for (const friendship of friendships) {
      const peerId = friendship.leftUserId === userId ? friendship.rightUserId : friendship.leftUserId;
      io.to(userRoom(peerId)).emit('friends:updated');
    }
    io.in(userRoom(userId)).disconnectSockets(true);
    response.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      path: '/api',
      sameSite: 'strict',
      secure: config.isProduction
    });
    response.status(204).end();
  });

  return router;
}
