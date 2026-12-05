import { Router, type RequestHandler } from 'express';
import { prisma } from '../db.js';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrf } from '../auth/csrf.js';
import { config } from '../config.js';
import { hasAcceptedFriendship } from '../friends/access.js';
import { createCallIceServers } from './call-ice.js';
import {
  attachmentContentDisposition,
  detectContentType,
  parseAttachmentUpload,
  sanitizeFileName
} from './uploads.js';
import {
  serializeMessage,
  userRoom,
  type ChatSocketServer
} from './socket.js';
import {
  attachmentCaptionSchema,
  conversationIdSchema,
  messageEditSchema,
  messageIdSchema,
  messageReactionSchema,
  usernameSchema
} from './validation.js';

type SummaryConversation = {
  id: string;
  members: Array<{
    userId: string;
    user: { id: string; username: string; displayName: string };
  }>;
  messages: Array<{
    id: string;
    body: string | null;
    senderId: string;
    createdAt: Date;
    deletedAt: Date | null;
    attachment: { fileName: string; contentType: string } | null;
  }>;
};

function summarizeConversation(conversation: SummaryConversation, userId: string) {
  const peer = conversation.members.find((member) => member.userId !== userId)?.user;
  if (!peer) return null;

  const latest = conversation.messages[0];
  return {
    id: conversation.id,
    peer,
    latestMessage: latest
      ? {
          id: latest.id,
          body: latest.deletedAt
            ? 'Message deleted'
            : latest.body ?? (latest.attachment?.contentType.startsWith('audio/')
              ? 'Voice message'
              : `Attachment: ${latest.attachment?.fileName ?? 'File'}`),
          senderId: latest.senderId,
          createdAt: latest.createdAt.toISOString()
        }
      : null
  };
}

const conversationInclude = {
  members: {
    include: { user: { select: { id: true, username: true, displayName: true } } }
  },
  messages: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    include: { attachment: { select: { fileName: true, contentType: true } } }
  }
};

async function getAttachmentPeer(
  userId: string,
  conversationId: string
): Promise<{ peerId: string } | { status: 403 | 404; error: string }> {
  const membership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { conversationId: true }
  });
  if (!membership) return { status: 404, error: 'Conversation not found.' };

  const peerId = (await prisma.conversationMember.findFirst({
    where: { conversationId, userId: { not: userId } },
    select: { userId: true }
  }))?.userId;
  if (!peerId || !await hasAcceptedFriendship(userId, peerId)) {
    return { status: 403, error: 'An accepted friendship is required.' };
  }
  return { peerId };
}

async function getMessageAccess(
  userId: string,
  messageId: string
): Promise<
  | { message: { id: string; conversationId: string; senderId: string; deletedAt: Date | null }; peerId: string }
  | { status: 403 | 404; error: string }
> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, conversationId: true, senderId: true, deletedAt: true }
  });
  if (!message) return { status: 404, error: 'Message not found.' };
  const access = await getAttachmentPeer(userId, message.conversationId);
  if ('status' in access) {
    return access.status === 404
      ? { status: 404, error: 'Message not found.' }
      : access;
  }
  return { message, peerId: access.peerId };
}

export function createChatRouter(io: ChatSocketServer) {
  const router = Router();
  router.use(requireAuth);
  const authorizeAttachmentUpload: RequestHandler = async (request, response, next) => {
    const userId = request.authUser?.id;
    const parsedId = conversationIdSchema.safeParse(request.params.conversationId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid conversation.' });
      return;
    }

    const access = await getAttachmentPeer(userId, parsedId.data);
    if ('status' in access) {
      response.status(access.status).json({ error: access.error });
      return;
    }
    next();
  };

  router.get('/calls/ice-servers', (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    response.setHeader('Cache-Control', 'private, no-store');
    response.json({
      iceServers: createCallIceServers(userId, config.turnUrls, config.turnSharedSecret)
    });
  });

  router.get('/conversations', async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const memberships = await prisma.conversationMember.findMany({
      where: { userId },
      include: { conversation: { include: conversationInclude } },
      orderBy: { conversation: { updatedAt: 'desc' } }
    });
    const conversations = (await Promise.all(memberships.map(async ({ conversation }) => {
      const access = await getAttachmentPeer(userId, conversation.id);
      return 'status' in access ? null : summarizeConversation(conversation, userId);
    }))).filter((conversation) => conversation !== null);

    response.json({ conversations });
  });

  router.post('/conversations', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const parsed = usernameSchema.safeParse(request.body?.username);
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
      response.status(400).json({ error: 'You cannot start a conversation with yourself.' });
      return;
    }
    if (!await hasAcceptedFriendship(userId, peer.id)) {
      response.status(403).json({ error: 'Send and accept a friend request before starting a conversation.' });
      return;
    }

    const directKey = [userId, peer.id].sort().join(':');
    const conversation = await prisma.$transaction(async (transaction) => {
      const createdOrExisting = await transaction.conversation.upsert({
        where: { directKey },
        create: { directKey },
        update: {}
      });
      await transaction.conversationMember.createMany({
        data: [
          { conversationId: createdOrExisting.id, userId },
          { conversationId: createdOrExisting.id, userId: peer.id }
        ],
        skipDuplicates: true
      });
      return transaction.conversation.findUniqueOrThrow({
        where: { id: createdOrExisting.id },
        include: conversationInclude
      });
    });

    io.to(userRoom(peer.id)).emit('conversation:created');
    response.status(201).json({
      conversation: summarizeConversation(conversation, userId)
    });
  });

  router.delete('/conversations/:conversationId', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = conversationIdSchema.safeParse(request.params.conversationId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid conversation.' });
      return;
    }

    const access = await getAttachmentPeer(userId, parsedId.data);
    if ('status' in access) {
      response.status(access.status).json({ error: access.error });
      return;
    }

    await prisma.conversation.delete({ where: { id: parsedId.data } });
    const payload = { conversationId: parsedId.data };
    io.to(userRoom(userId)).emit('conversation:deleted', payload);
    io.to(userRoom(access.peerId)).emit('conversation:deleted', payload);
    response.status(204).end();
  });

  router.get('/conversations/:conversationId/messages', async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = conversationIdSchema.safeParse(request.params.conversationId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid conversation.' });
      return;
    }

    const conversationId = parsedId.data;
    const access = await getAttachmentPeer(userId, conversationId);
    if ('status' in access) {
      response.status(access.status).json({ error: access.error });
      return;
    }
    const peerId = (await prisma.conversationMember.findFirst({
      where: { conversationId, userId: { not: userId } },
      select: { userId: true }
    }))?.userId;
    if (!peerId || !await hasAcceptedFriendship(userId, peerId)) {
      response.status(403).json({ error: 'An accepted friendship is required to view this conversation.' });
      return;
    }

    const messages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        sender: { select: { id: true, username: true, displayName: true } },
        attachment: {
          select: { id: true, fileName: true, contentType: true, size: true }
        },
        reactions: { select: { emoji: true, userId: true } }
      }
    });

    response.json({ messages: messages.reverse().map(serializeMessage) });
  });

  router.patch('/messages/:messageId', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = messageIdSchema.safeParse(request.params.messageId);
    const parsedBody = messageEditSchema.safeParse(request.body);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success || !parsedBody.success) {
      response.status(400).json({ error: 'Enter a message of up to 4,000 characters.' });
      return;
    }

    const access = await getMessageAccess(userId, parsedId.data);
    if ('status' in access) {
      response.status(access.status).json({ error: access.error });
      return;
    }
    if (access.message.senderId !== userId) {
      response.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    if (access.message.deletedAt) {
      response.status(409).json({ error: 'Deleted messages cannot be edited.' });
      return;
    }

    const message = await prisma.$transaction(async (transaction) => {
      const updated = await transaction.message.update({
        where: { id: parsedId.data },
        data: { body: parsedBody.data.body, editedAt: new Date() },
        include: {
          sender: { select: { id: true, username: true, displayName: true } },
          attachment: { select: { id: true, fileName: true, contentType: true, size: true } },
          reactions: { select: { emoji: true, userId: true } }
        }
      });
      await transaction.conversation.update({
        where: { id: access.message.conversationId },
        data: { updatedAt: new Date() }
      });
      return updated;
    });

    const serialized = serializeMessage(message);
    io.to(userRoom(userId)).emit('message:updated', serialized);
    io.to(userRoom(access.peerId)).emit('message:updated', serialized);
    response.json({ message: serialized });
  });

  router.delete('/messages/:messageId', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = messageIdSchema.safeParse(request.params.messageId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid message.' });
      return;
    }

    const access = await getMessageAccess(userId, parsedId.data);
    if ('status' in access) {
      response.status(access.status).json({ error: access.error });
      return;
    }
    if (access.message.senderId !== userId) {
      response.status(403).json({ error: 'You can only delete your own messages.' });
      return;
    }
    if (access.message.deletedAt) {
      response.status(204).end();
      return;
    }

    const deletedAt = new Date();
    await prisma.$transaction(async (transaction) => {
      await transaction.messageAttachment.deleteMany({ where: { messageId: parsedId.data } });
      await transaction.messageReaction.deleteMany({ where: { messageId: parsedId.data } });
      await transaction.message.update({
        where: { id: parsedId.data },
        data: { body: null, deletedAt }
      });
      await transaction.conversation.update({
        where: { id: access.message.conversationId },
        data: { updatedAt: deletedAt }
      });
    });
    const payload = {
      messageId: parsedId.data,
      conversationId: access.message.conversationId,
      deletedAt: deletedAt.toISOString()
    };
    io.to(userRoom(userId)).emit('message:deleted', payload);
    io.to(userRoom(access.peerId)).emit('message:deleted', payload);
    response.status(204).end();
  });

  router.put('/messages/:messageId/reactions', requireCsrf, async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = messageIdSchema.safeParse(request.params.messageId);
    const parsedEmoji = messageReactionSchema.safeParse(request.body?.emoji);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success || !parsedEmoji.success) {
      response.status(400).json({ error: 'Choose a supported reaction.' });
      return;
    }

    const access = await getMessageAccess(userId, parsedId.data);
    if ('status' in access) {
      response.status(access.status).json({ error: access.error });
      return;
    }
    if (access.message.deletedAt) {
      response.status(409).json({ error: 'Deleted messages cannot be reacted to.' });
      return;
    }

    const reactions = await prisma.$transaction(async (transaction) => {
      await transaction.messageReaction.upsert({
        where: {
          messageId_userId_emoji: {
            messageId: parsedId.data,
            userId,
            emoji: parsedEmoji.data
          }
        },
        create: { messageId: parsedId.data, userId, emoji: parsedEmoji.data },
        update: {}
      });
      return transaction.messageReaction.findMany({
        where: { messageId: parsedId.data },
        select: { emoji: true, userId: true }
      });
    });
    const payload = {
      messageId: parsedId.data,
      conversationId: access.message.conversationId,
      reactions
    };
    io.to(userRoom(userId)).emit('message:reactions', payload);
    io.to(userRoom(access.peerId)).emit('message:reactions', payload);
    response.json({ reactions });
  });

  router.delete(
    '/messages/:messageId/reactions/:emoji',
    requireCsrf,
    async (request, response) => {
      const userId = request.authUser?.id;
      const parsedId = messageIdSchema.safeParse(request.params.messageId);
      const parsedEmoji = messageReactionSchema.safeParse(request.params.emoji);
      if (!userId) {
        response.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!parsedId.success || !parsedEmoji.success) {
        response.status(400).json({ error: 'Choose a supported reaction.' });
        return;
      }

      const access = await getMessageAccess(userId, parsedId.data);
      if ('status' in access) {
        response.status(access.status).json({ error: access.error });
        return;
      }
      if (access.message.deletedAt) {
        response.status(409).json({ error: 'Deleted messages cannot be reacted to.' });
        return;
      }

      const reactions = await prisma.$transaction(async (transaction) => {
        await transaction.messageReaction.deleteMany({
          where: { messageId: parsedId.data, userId, emoji: parsedEmoji.data }
        });
        return transaction.messageReaction.findMany({
          where: { messageId: parsedId.data },
          select: { emoji: true, userId: true }
        });
      });
      const payload = {
        messageId: parsedId.data,
        conversationId: access.message.conversationId,
        reactions
      };
      io.to(userRoom(userId)).emit('message:reactions', payload);
      io.to(userRoom(access.peerId)).emit('message:reactions', payload);
      response.json({ reactions });
    }
  );

  router.post(
    '/conversations/:conversationId/attachments',
    requireCsrf,
    authorizeAttachmentUpload,
    parseAttachmentUpload,
    async (request, response) => {
      const userId = request.authUser?.id;
      const parsedId = conversationIdSchema.safeParse(request.params.conversationId);
      if (!userId) {
        response.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!parsedId.success) {
        response.status(400).json({ error: 'Invalid conversation.' });
        return;
      }
      if (!request.file) {
        response.status(400).json({ error: 'Choose a file to attach.' });
        return;
      }

      const caption = attachmentCaptionSchema.safeParse(request.body?.caption ?? '');
      if (!caption.success) {
        response.status(400).json({ error: 'Captions must be 4,000 characters or fewer.' });
        return;
      }

      const conversationId = parsedId.data;
      const access = await getAttachmentPeer(userId, conversationId);
      if ('status' in access) {
        response.status(access.status).json({ error: access.error });
        return;
      }
      const { peerId } = access;

      const file = request.file;
      const contentType = detectContentType(file.buffer);
      const message = await prisma.$transaction(async (transaction) => {
        const created = await transaction.message.create({
          data: {
            conversationId,
            senderId: userId,
            body: caption.data || null,
            attachment: {
              create: {
                fileName: sanitizeFileName(file.originalname),
                contentType,
                size: file.size,
                data: Uint8Array.from(file.buffer)
              }
            }
          },
          include: {
            sender: { select: { id: true, username: true, displayName: true } },
            attachment: {
              select: { id: true, fileName: true, contentType: true, size: true }
            },
            reactions: { select: { emoji: true, userId: true } }
          }
        });
        await transaction.conversation.update({
          where: { id: conversationId },
          data: { updatedAt: new Date() }
        });
        return transaction.message.findUniqueOrThrow({
          where: { id: created.id },
          include: {
            sender: { select: { id: true, username: true, displayName: true } },
            attachment: {
              select: { id: true, fileName: true, contentType: true, size: true }
            },
            reactions: { select: { emoji: true, userId: true } }
          }
        });
      });

      const serialized = serializeMessage(message);
      io.to(userRoom(userId)).emit('message:new', serialized);
      io.to(userRoom(peerId)).emit('message:new', serialized);
      response.status(201).json({ message: serialized });
    }
  );

  router.get('/attachments/:attachmentId', async (request, response) => {
    const userId = request.authUser?.id;
    const parsedId = conversationIdSchema.safeParse(request.params.attachmentId);
    if (!userId) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid attachment.' });
      return;
    }

    const attachment = await prisma.messageAttachment.findUnique({
      where: { id: parsedId.data },
      include: { message: { select: { conversationId: true } } }
    });
    if (!attachment) {
      response.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const conversationId = attachment.message.conversationId;
    const access = await getAttachmentPeer(userId, conversationId);
    if ('status' in access) {
      response.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader(
      'Content-Disposition',
      attachmentContentDisposition(attachment.fileName, attachment.contentType)
    );
    response.type(attachment.contentType).send(Buffer.from(attachment.data));
  });

  return router;
}
