import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { Prisma } from '../../prisma/generated/client/client.js';
import { createCsrfToken, createSessionToken, hashSessionToken } from '../security.js';
import { CSRF_COOKIE, requireCsrf } from './csrf.js';
import { requireAuth, SESSION_COOKIE } from './require-auth.js';
import { loginSchema, registerSchema } from './validation.js';

const router = Router();
const REMEMBER_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const TEMP_SESSION_MS = 12 * 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);
const cookieDefaults = {
  httpOnly: true,
  path: '/api',
  sameSite: 'strict' as const,
  secure: config.isProduction
};
const authRateLimit = rateLimit({
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again later.' },
  windowMs: 15 * 60 * 1000
});

function validationError(error: z.ZodError): { error: string; fields: string[] } {
  return {
    error: 'Please check the information you entered.',
    fields: error.issues.map((issue) => issue.path.join('.'))
  };
}

function setSessionCookie(response: Response, token: string, remember: boolean): void {
  const options = remember
    ? { ...cookieDefaults, maxAge: REMEMBER_SESSION_MS }
    : cookieDefaults;
  response.cookie(SESSION_COOKIE, token, options);
}

async function createSession(userId: string, remember: boolean): Promise<string> {
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + (remember ? REMEMBER_SESSION_MS : TEMP_SESSION_MS));

  await prisma.$transaction(async (transaction) => {
    await transaction.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await transaction.session.create({
      data: { tokenHash: hashSessionToken(token), userId, expiresAt }
    });
  });

  return token;
}

function publicUser(user: {
  id: string;
  username: string;
  displayName: string;
  createdAt: Date;
  profile?: { bio: string; avatarContentType: string | null; updatedAt: Date } | null;
}) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    bio: user.profile?.bio ?? '',
    avatarUrl: user.profile?.avatarContentType
      ? `/api/profiles/${encodeURIComponent(user.id)}/avatar?v=${user.profile.updatedAt.getTime()}`
      : null,
    createdAt: user.createdAt.toISOString()
  };
}

router.get('/csrf', (_request, response) => {
  const csrf = createCsrfToken(config.csrfSecret);
  response.cookie(CSRF_COOKIE, csrf.cookie, cookieDefaults);
  response.json({ csrfToken: csrf.token });
});

router.post('/register', authRateLimit, requireCsrf, async (request, response) => {
  const parsed = registerSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json(validationError(parsed.error));
    return;
  }

  const { username, displayName, password, remember } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + (remember ? REMEMBER_SESSION_MS : TEMP_SESSION_MS));

  try {
    const user = await prisma.$transaction(async (transaction) => {
      const createdUser = await transaction.user.create({
        data: {
          username,
          displayName,
          passwordHash,
          profile: { create: {} }
        },
        include: { profile: { select: { bio: true, avatarContentType: true, updatedAt: true } } }
      });
      await transaction.session.create({
        data: { tokenHash: hashSessionToken(token), userId: createdUser.id, expiresAt }
      });
      return createdUser;
    });

    setSessionCookie(response, token, remember);
    response.status(201).json({ user: publicUser(user) });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      response.status(409).json({ error: 'That username is unavailable.' });
      return;
    }
    throw error;
  }
});

router.post('/login', authRateLimit, requireCsrf, async (request, response) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json(validationError(parsed.error));
    return;
  }

  const { username, password, remember } = parsed.data;
  const user = await prisma.user.findUnique({
    where: { username },
    include: { profile: { select: { bio: true, avatarContentType: true, updatedAt: true } } }
  });
  const passwordMatches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

  if (!user || !passwordMatches) {
    response.status(401).json({ error: 'Username or password is incorrect.' });
    return;
  }

  const token = await createSession(user.id, remember);
  setSessionCookie(response, token, remember);
  response.json({ user: publicUser(user) });
});

router.get('/session', requireAuth, async (request, response) => {
  const user = request.authUser;
  if (!user) {
    response.status(401).json({ error: 'Authentication required.' });
    return;
  }

  response.json({ user });
});

router.post('/logout', requireCsrf, async (request, response) => {
  const token: unknown = request.cookies?.[SESSION_COOKIE];
  if (typeof token === 'string' && /^[\w-]{43}$/.test(token)) {
    await prisma.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  }

  response.clearCookie(SESSION_COOKIE, cookieDefaults);
  response.status(204).end();
});

export { router as authRouter };
