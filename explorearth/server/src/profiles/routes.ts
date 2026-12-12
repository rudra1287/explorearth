import { Router } from 'express';
import multer from 'multer';
import { Prisma } from '../../prisma/generated/client/client.js';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrf } from '../auth/csrf.js';
import { prisma } from '../db.js';
import { hasAcceptedFriendship, hasBlockedEitherWay } from '../friends/access.js';
import {
  detectProfileImageType,
  MAX_PROFILE_IMAGE_SIZE,
  profileSchema,
  profileSettingsSchema,
  profileUserIdSchema,
  profileUsernameSchema
} from './validation.js';

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROFILE_IMAGE_SIZE, files: 1, fields: 0, parts: 1 }
});
const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * MAX_PROFILE_IMAGE_SIZE, files: 1, fields: 0, parts: 1 }
});

function profileAvatarUrl(
  userId: string,
  profile: { avatarContentType: string | null; updatedAt: Date } | null
): string | null {
  if (!profile?.avatarContentType) return null;
  return `/api/profiles/${encodeURIComponent(userId)}/avatar?v=${profile.updatedAt.getTime()}`;
}

function profileCoverUrl(
  userId: string,
  profile: { coverContentType: string | null; updatedAt: Date } | null
): string | null {
  if (!profile?.coverContentType) return null;
  return `/api/profiles/${encodeURIComponent(userId)}/cover?v=${profile.updatedAt.getTime()}`;
}

function serializeProfile(user: {
  id: string;
  username: string;
  displayName: string;
  createdAt: Date;
  profile: {
    bio: string;
    avatarContentType: string | null;
    coverContentType: string | null;
    updatedAt: Date;
  } | null;
}) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    bio: user.profile?.bio ?? '',
    avatarUrl: profileAvatarUrl(user.id, user.profile),
    coverUrl: profileCoverUrl(user.id, user.profile),
    createdAt: user.createdAt.toISOString()
  };
}

async function mayViewProfile(viewerId: string, userId: string, visibility: 'FRIENDS' | 'PUBLIC') {
  if (viewerId === userId) return true;
  if (await hasBlockedEitherWay(viewerId, userId)) return false;
  return visibility === 'PUBLIC' || await hasAcceptedFriendship(viewerId, userId);
}

export function createProfilesRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/me', async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        displayName: true,
        createdAt: true,
        profile: {
          select: {
            bio: true,
            avatarContentType: true,
            coverContentType: true,
            updatedAt: true
          }
        }
      }
    });
    if (!user) {
      response.status(404).json({ error: 'Profile not found.' });
      return;
    }
    response.json({ profile: serializeProfile(user) });
  });

  router.patch('/me', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsed = profileSchema.safeParse(request.body);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: 'Display name must be 1–50 characters and bio 160 characters or fewer.' });
      return;
    }

    try {
      const user = await prisma.$transaction(async (transaction) => {
        await transaction.user.update({
          where: { id: userId },
          data: {
            ...(parsed.data.username ? { username: parsed.data.username } : {}),
            displayName: parsed.data.displayName
          }
        });
        await transaction.userProfile.upsert({
          where: { userId },
          create: { userId, bio: parsed.data.bio },
          update: { bio: parsed.data.bio }
        });
        return transaction.user.findUniqueOrThrow({
          where: { id: userId },
          select: {
            id: true,
            username: true,
            displayName: true,
            createdAt: true,
            profile: {
              select: {
                bio: true,
                avatarContentType: true,
                coverContentType: true,
                updatedAt: true
              }
            }
          }
        });
      });
      response.json({ profile: serializeProfile(user) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        response.status(409).json({ error: 'That username is unavailable.' });
        return;
      }
      throw error;
    }
  });

  router.get('/me/settings', async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const settings = await prisma.userProfile.findUnique({
      where: { userId },
      select: {
        visibility: true,
        showOnline: true,
        showLastSeen: true,
        readReceipts: true,
        notifications: true
      }
    });
    response.json({ settings });
  });

  router.patch('/me/settings', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsed = profileSettingsSchema.safeParse(request.body);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: 'Invalid profile privacy settings.' });
      return;
    }
    const settings = await prisma.userProfile.upsert({
      where: { userId },
      create: { userId, ...parsed.data },
      update: parsed.data,
      select: {
        visibility: true,
        showOnline: true,
        showLastSeen: true,
        readReceipts: true,
        notifications: true
      }
    });
    response.json({ settings });
  });

  router.put('/me/avatar', requireCsrf, (request, response, next) => {
    avatarUpload.single('avatar')(request, response, (error: unknown) => {
      if (!error) {
        next();
        return;
      }
      if (error instanceof multer.MulterError) {
        const tooLarge = error.code === 'LIMIT_FILE_SIZE';
        response.status(tooLarge ? 413 : 400).json({
          error: tooLarge
            ? 'Profile photos must be 2 MB or smaller.'
            : 'Upload one profile photo.'
        });
        return;
      }
      next(error);
    });
  }, async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!request.file) {
      response.status(400).json({ error: 'Choose a profile photo.' });
      return;
    }

    const contentType = detectProfileImageType(request.file.buffer);
    if (!contentType) {
      response.status(400).json({ error: 'Profile photos must be valid PNG, JPEG, or WebP images.' });
      return;
    }

    const profile = await prisma.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        avatarContentType: contentType,
        avatarData: Uint8Array.from(request.file.buffer)
      },
      update: {
        avatarContentType: contentType,
        avatarData: Uint8Array.from(request.file.buffer)
      },
      select: {
        bio: true,
        avatarContentType: true,
        coverContentType: true,
        updatedAt: true
      }
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, username: true, displayName: true, createdAt: true }
    });
    response.json({
      profile: serializeProfile({ ...user, profile })
    });
  });

  router.delete('/me/avatar', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const profile = await prisma.userProfile.update({
      where: { userId },
      data: { avatarContentType: null, avatarData: null },
      select: {
        bio: true,
        avatarContentType: true,
        coverContentType: true,
        updatedAt: true
      }
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, username: true, displayName: true, createdAt: true }
    });
    response.json({ profile: serializeProfile({ ...user, profile }) });
  });

  router.put('/me/cover', requireCsrf, (request, response, next) => {
    coverUpload.single('cover')(request, response, (error: unknown) => {
      if (!error) {
        next();
        return;
      }
      if (error instanceof multer.MulterError) {
        const tooLarge = error.code === 'LIMIT_FILE_SIZE';
        response.status(tooLarge ? 413 : 400).json({
          error: tooLarge
            ? 'Cover images must be 10 MB or smaller.'
            : 'Upload one cover image.'
        });
        return;
      }
      next(error);
    });
  }, async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!request.file) {
      response.status(400).json({ error: 'Choose a cover image.' });
      return;
    }

    const contentType = detectProfileImageType(request.file.buffer);
    if (!contentType) {
      response.status(400).json({ error: 'Cover images must be valid PNG, JPEG, or WebP images.' });
      return;
    }
    const profile = await prisma.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        coverContentType: contentType,
        coverData: Uint8Array.from(request.file.buffer)
      },
      update: {
        coverContentType: contentType,
        coverData: Uint8Array.from(request.file.buffer)
      },
      select: {
        bio: true,
        avatarContentType: true,
        coverContentType: true,
        updatedAt: true
      }
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, username: true, displayName: true, createdAt: true }
    });
    response.json({ profile: serializeProfile({ ...user, profile }) });
  });

  router.delete('/me/cover', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const profile = await prisma.userProfile.update({
      where: { userId },
      data: { coverContentType: null, coverData: null },
      select: {
        bio: true,
        avatarContentType: true,
        coverContentType: true,
        updatedAt: true
      }
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, username: true, displayName: true, createdAt: true }
    });
    response.json({ profile: serializeProfile({ ...user, profile }) });
  });

  router.get('/username/:username', async (request, response) => {
    const viewerId = request.authUser?.id;
    const parsedUsername = profileUsernameSchema.safeParse(request.params.username);
    if (!viewerId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedUsername.success) {
      response.status(400).json({ error: 'Invalid profile.' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { username: parsedUsername.data },
      select: {
        id: true,
        username: true,
        displayName: true,
        createdAt: true,
        profile: {
          select: {
            bio: true,
            avatarContentType: true,
            coverContentType: true,
            visibility: true,
            updatedAt: true
          }
        }
      }
    });
    if (!user || !await mayViewProfile(viewerId, user.id, user.profile?.visibility ?? 'FRIENDS')) {
      response.status(404).json({ error: 'Profile not found.' });
      return;
    }
    response.json({ profile: serializeProfile(user) });
  });

  router.get('/:userId', async (request, response) => {
    const viewerId = request.authUser?.id;
    const parsedId = profileUserIdSchema.safeParse(request.params.userId);
    if (!viewerId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid profile.' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: parsedId.data },
      select: {
        id: true,
        username: true,
        displayName: true,
        createdAt: true,
        profile: {
          select: {
            bio: true,
            avatarContentType: true,
            coverContentType: true,
            visibility: true,
            updatedAt: true
          }
        }
      }
    });
    if (!user || !await mayViewProfile(viewerId, user.id, user.profile?.visibility ?? 'FRIENDS')) {
      response.status(404).json({ error: 'Profile not found.' });
      return;
    }
    response.json({ profile: serializeProfile(user) });
  });

  router.get('/:userId/avatar', async (request, response) => {
    const viewerId = request.authUser?.id;
    const parsedId = profileUserIdSchema.safeParse(request.params.userId);
    if (!viewerId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid profile photo.' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: parsedId.data },
      select: {
        profile: {
          select: {
            avatarContentType: true,
            avatarData: true,
            visibility: true
          }
        }
      }
    });
    const profile = user?.profile;
    if (!profile || !await mayViewProfile(viewerId, parsedId.data, profile.visibility)) {
      response.status(404).json({ error: 'Profile photo not found.' });
      return;
    }
    if (!profile?.avatarContentType || !profile.avatarData) {
      response.status(404).json({ error: 'Profile photo not found.' });
      return;
    }
    response.setHeader('Cache-Control', 'private, no-store');
    response.type(profile.avatarContentType).send(Buffer.from(profile.avatarData));
  });

  router.get('/:userId/cover', async (request, response) => {
    const viewerId = request.authUser?.id;
    const parsedId = profileUserIdSchema.safeParse(request.params.userId);
    if (!viewerId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid profile cover.' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: parsedId.data },
      select: {
        profile: {
          select: {
            coverContentType: true,
            coverData: true,
            visibility: true
          }
        }
      }
    });
    const profile = user?.profile;
    if (!profile || !await mayViewProfile(viewerId, parsedId.data, profile.visibility)) {
      response.status(404).json({ error: 'Profile cover not found.' });
      return;
    }
    if (!profile.coverContentType || !profile.coverData) {
      response.status(404).json({ error: 'Profile cover not found.' });
      return;
    }
    response.setHeader('Cache-Control', 'private, no-store');
    response.type(profile.coverContentType).send(Buffer.from(profile.coverData));
  });

  return router;
}
