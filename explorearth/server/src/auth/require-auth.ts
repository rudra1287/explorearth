import type { RequestHandler } from 'express';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { hashSessionToken } from '../security.js';

export const SESSION_COOKIE = 'explorearth_session';

export type AuthenticatedUser = {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
};

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      authSessionId?: string;
    }
  }
}

export const requireAuth: RequestHandler = async (request, response, next) => {
  const token: unknown = request.cookies?.[SESSION_COOKIE];
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) {
    response.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: {
      user: {
        include: { profile: { select: { bio: true, avatarContentType: true, updatedAt: true } } }
      }
    }
  });

  if (!session || session.expiresAt <= new Date()) {
    if (session) {
      await prisma.session.delete({ where: { id: session.id } });
    }
    response.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      path: '/api',
      sameSite: 'strict',
      secure: config.isProduction
    });
    response.status(401).json({ error: 'Authentication required.' });
    return;
  }

  request.authUser = {
    id: session.user.id,
    username: session.user.username,
    displayName: session.user.displayName,
    bio: session.user.profile?.bio ?? '',
    avatarUrl: session.user.profile?.avatarContentType
      ? `/api/profiles/${encodeURIComponent(session.user.id)}/avatar?v=${session.user.profile.updatedAt.getTime()}`
      : null
  };
  request.authSessionId = session.id;
  next();
};
