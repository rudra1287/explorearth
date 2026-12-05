import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { SESSION_COOKIE } from '../auth/require-auth.js';
import { prisma } from '../db.js';
import { hasAcceptedFriendship } from '../friends/access.js';
import { hashSessionToken } from '../security.js';
import {
  callIdPayloadSchema,
  callSignalPayloadSchema,
  startCallSchema
} from './call-validation.js';
import { conversationIdSchema, messageSchema, typingUpdateSchema } from './validation.js';
import type {
  CallEndReason,
  ChatMessage,
  ClientToServerEvents,
  InterServerEvents,
  PresenceUpdate,
  ServerToClientEvents,
  SocketData
} from './types.js';

type ChatSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

export type ChatSocketServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

function getSessionToken(cookieHeader: string | undefined): string | null {
  const cookie = cookieHeader
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  const token = cookie?.slice(SESSION_COOKIE.length + 1);
  return token && /^[\w-]{43}$/.test(token) ? token : null;
}

export function conversationRoom(id: string): string {
  return `conversation:${id}`;
}

export function userRoom(id: string): string {
  return `user:${id}`;
}

function serializeMessage(message: {
  id: string;
  conversationId: string;
  body: string | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  sender: { id: string; username: string; displayName: string };
  attachment: { id: string; fileName: string; contentType: string; size: number } | null;
  reactions: Array<{ emoji: string; userId: string }>;
}): ChatMessage {
  return {
    id: message.id,
    conversationId: message.conversationId,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
    editedAt: message.editedAt?.toISOString() ?? null,
    deletedAt: message.deletedAt?.toISOString() ?? null,
    sender: message.sender,
    attachment: message.deletedAt ? null : message.attachment,
    reactions: message.deletedAt ? [] : message.reactions
  };
}

export { serializeMessage };

export function createChatSocket(httpServer: HttpServer): ChatSocketServer {
  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >(httpServer, { path: '/api/socket.io' });
  const connectedSockets = new Map<string, Set<string>>();
  const presenceVersions = new Map<string, number>();
  const activeCalls = new Map<string, {
    callId: string;
    conversationId: string;
    callerId: string;
    calleeId: string;
    callerSocketId: string;
    calleeSocketId: string;
    media: 'audio' | 'video';
    status: 'ringing' | 'active';
  }>();
  const userCalls = new Map<string, string>();
  const callStartAttempts = new Map<string, number[]>();
  const callTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

  function finishCall(callId: string, reason: CallEndReason, actorSocketId: string): void {
    const call = activeCalls.get(callId);
    if (!call) return;
    activeCalls.delete(callId);
    const timeout = callTimeouts.get(callId);
    if (timeout) clearTimeout(timeout);
    callTimeouts.delete(callId);
    if (userCalls.get(call.callerId) === callId) userCalls.delete(call.callerId);
    if (userCalls.get(call.calleeId) === callId) userCalls.delete(call.calleeId);
    const peerSocketId = actorSocketId === call.callerSocketId
      ? call.calleeSocketId
      : call.callerSocketId;
    io.to(peerSocketId).emit('call:ended', { callId, reason });
  }

  function callPeerSocketId(call: {
    callerSocketId: string;
    calleeSocketId: string;
  }, socketId: string): string | null {
    if (socketId === call.callerSocketId) return call.calleeSocketId;
    if (socketId === call.calleeSocketId) return call.callerSocketId;
    return null;
  }

  function nextPresenceVersion(userId: string): number {
    const version = (presenceVersions.get(userId) ?? 0) + 1;
    presenceVersions.set(userId, version);
    return version;
  }

  async function emitPresenceSnapshot(socket: ChatSocket): Promise<void> {
    const userId = socket.data.userId;
    const friendships = await prisma.friendship.findMany({
      where: {
        status: 'ACCEPTED',
        OR: [{ leftUserId: userId }, { rightUserId: userId }]
      },
      select: {
        leftUserId: true,
        leftUser: {
          select: {
            id: true,
            lastSeenAt: true,
            profile: { select: { showOnline: true, showLastSeen: true } }
          }
        },
        rightUser: {
          select: {
            id: true,
            lastSeenAt: true,
            profile: { select: { showOnline: true, showLastSeen: true } }
          }
        }
      }
    });

    const snapshot: PresenceUpdate[] = friendships.map((friendship) => {
      const peer = friendship.leftUserId === userId
        ? friendship.rightUser
        : friendship.leftUser;
      const actualOnline = (connectedSockets.get(peer.id)?.size ?? 0) > 0;
      const showOnline = peer.profile?.showOnline ?? true;
      return {
        userId: peer.id,
        online: showOnline && actualOnline,
        lastSeenAt: showOnline && (peer.profile?.showLastSeen ?? true) && !actualOnline
          ? peer.lastSeenAt?.toISOString() ?? null
          : null
      };
    });
    socket.emit('presence:snapshot', snapshot);
  }

  async function broadcastPresence(
    userId: string,
    lastSeenAt: Date | null,
    version: number
  ): Promise<void> {
    const [friendships, userProfile] = await Promise.all([
      prisma.friendship.findMany({
        where: {
          status: 'ACCEPTED',
          OR: [{ leftUserId: userId }, { rightUserId: userId }]
        },
        select: { leftUserId: true, rightUserId: true }
      }),
      prisma.userProfile.findUnique({
        where: { userId },
        select: { showOnline: true, showLastSeen: true }
      })
    ]);
    if (presenceVersions.get(userId) !== version) return;

    const actualOnline = (connectedSockets.get(userId)?.size ?? 0) > 0;
    const showOnline = userProfile?.showOnline ?? true;
    const presence: PresenceUpdate = {
      userId,
      online: showOnline && actualOnline,
      lastSeenAt: showOnline && (userProfile?.showLastSeen ?? true) && !actualOnline
        ? lastSeenAt?.toISOString() ?? null
        : null
    };
    for (const friendship of friendships) {
      const peerId = friendship.leftUserId === userId
        ? friendship.rightUserId
        : friendship.leftUserId;
      io.to(userRoom(peerId)).emit('presence:update', presence);
    }
    if (!actualOnline && presenceVersions.get(userId) === version) {
      presenceVersions.delete(userId);
    }
  }

  io.use(async (socket, next) => {
    try {
      const token = getSessionToken(socket.handshake.headers.cookie);
      if (!token) {
        next(new Error('Authentication required.'));
        return;
      }

      const session = await prisma.session.findUnique({
        where: { tokenHash: hashSessionToken(token) },
        select: { userId: true, expiresAt: true }
      });

      if (!session || session.expiresAt <= new Date()) {
        next(new Error('Authentication required.'));
        return;
      }

      socket.data.userId = session.userId;
      next();
    } catch (error) {
      console.error('Socket authentication failed.', error);
      next(new Error('Authentication service unavailable.'));
    }
  });

  io.on('connection', (socket) => {
    void socket.join(userRoom(socket.data.userId));
    const sentAt: number[] = [];
    const callSignalsAt: number[] = [];
    let typingConversationId: string | null = null;
    const userSockets = connectedSockets.get(socket.data.userId) ?? new Set<string>();
    const wasOffline = userSockets.size === 0;
    userSockets.add(socket.id);
    connectedSockets.set(socket.data.userId, userSockets);

    if (wasOffline) {
      const version = nextPresenceVersion(socket.data.userId);
      void prisma.user.update({
        where: { id: socket.data.userId },
        data: { lastSeenAt: null }
      }).catch((error: unknown) => console.error('Could not update online presence.', error));
      void broadcastPresence(socket.data.userId, null, version)
        .catch((error: unknown) => console.error('Could not publish online presence.', error));
    }
    void emitPresenceSnapshot(socket)
      .catch((error: unknown) => console.error('Could not load friend presence.', error));

    socket.on('presence:sync', () => {
      void emitPresenceSnapshot(socket)
        .catch((error: unknown) => console.error('Could not refresh friend presence.', error));
      const version = nextPresenceVersion(socket.data.userId);
      void prisma.user.findUnique({
        where: { id: socket.data.userId },
        select: { lastSeenAt: true }
      }).then((user) => {
        if (user) return broadcastPresence(socket.data.userId, user.lastSeenAt, version);
        return undefined;
      }).catch((error: unknown) => console.error('Could not publish presence preferences.', error));
    });

    socket.on('call:start', (payload, acknowledge) => {
      void (async () => {
        const parsed = startCallSchema.safeParse(payload);
        if (!parsed.success) {
          acknowledge({ ok: false, error: 'Choose a valid conversation and call type.' });
          return;
        }
        if (userCalls.has(socket.data.userId)) {
          acknowledge({ ok: false, error: 'You are already in a call.' });
          return;
        }
        const now = Date.now();
        const attempts = callStartAttempts.get(socket.data.userId) ?? [];
        while (attempts.length > 0 && attempts[0] < now - 60_000) attempts.shift();
        if (attempts.length >= 5) {
          acknowledge({ ok: false, error: 'Too many call attempts. Try again in a minute.' });
          return;
        }
        attempts.push(now);
        callStartAttempts.set(socket.data.userId, attempts);

        const members = await prisma.conversationMember.findMany({
          where: { conversationId: parsed.data.conversationId },
          select: {
            userId: true,
            user: { select: { id: true, username: true, displayName: true } }
          },
          take: 3
        });
        const caller = members.find((member) => member.userId === socket.data.userId);
        const peer = members.find((member) => member.userId !== socket.data.userId);
        if (!caller || !peer || members.length !== 2) {
          acknowledge({ ok: false, error: 'Conversation not found.' });
          return;
        }
        if (!await hasAcceptedFriendship(socket.data.userId, peer.userId)) {
          acknowledge({ ok: false, error: 'An accepted friendship is required to call.' });
          return;
        }
        const calleeSocketId = connectedSockets.get(peer.userId)?.values().next().value;
        if (!calleeSocketId) {
          acknowledge({ ok: false, error: 'This friend is offline and cannot receive a call.' });
          return;
        }
        if (userCalls.has(peer.userId)) {
          acknowledge({ ok: false, error: 'This friend is busy on another call.' });
          return;
        }

        const callId = randomUUID();
        const call = {
          callId,
          conversationId: parsed.data.conversationId,
          callerId: socket.data.userId,
          calleeId: peer.userId,
          callerSocketId: socket.id,
          calleeSocketId,
          media: parsed.data.media,
          status: 'ringing' as const
        };
        activeCalls.set(callId, call);
        userCalls.set(call.callerId, callId);
        userCalls.set(call.calleeId, callId);
        callTimeouts.set(callId, setTimeout(() => {
          finishCall(callId, 'cancelled', call.callerSocketId);
        }, 45_000));
        io.to(call.calleeSocketId).emit('call:incoming', {
          callId,
          conversationId: call.conversationId,
          media: call.media,
          caller: caller.user
        });
        acknowledge({ ok: true, callId });
      })().catch((error: unknown) => {
        console.error('Could not start call.', error);
        acknowledge({ ok: false, error: 'Could not start this call. Try again.' });
      });
    });

    socket.on('call:accept', (payload, acknowledge) => {
      const parsed = callIdPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledge({ ok: false, error: 'Invalid call.' });
        return;
      }
      const call = activeCalls.get(parsed.data.callId);
      if (!call || call.calleeSocketId !== socket.id || call.status !== 'ringing') {
        acknowledge({ ok: false, error: 'This call is no longer available.' });
        return;
      }
      call.status = 'active';
      const timeout = callTimeouts.get(call.callId);
      if (timeout) clearTimeout(timeout);
      callTimeouts.delete(call.callId);
      io.to(call.callerSocketId).emit('call:accepted', { callId: call.callId });
      acknowledge({ ok: true, callId: call.callId });
    });

    socket.on('call:end', (payload, acknowledge) => {
      const parsed = callIdPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledge?.({ ok: false, error: 'Invalid call.' });
        return;
      }
      const call = activeCalls.get(parsed.data.callId);
      if (!call || !callPeerSocketId(call, socket.id)) {
        acknowledge?.({ ok: false, error: 'This call is no longer available.' });
        return;
      }
      const reason: CallEndReason = call.status === 'active'
        ? 'ended'
        : call.callerSocketId === socket.id ? 'cancelled' : 'declined';
      finishCall(call.callId, reason, socket.id);
      acknowledge?.({ ok: true });
    });

    socket.on('call:signal', (payload, acknowledge) => {
      const parsed = callSignalPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledge?.({ ok: false, error: 'Invalid call signal.' });
        return;
      }
      const call = activeCalls.get(parsed.data.callId);
      const peerSocketId = call ? callPeerSocketId(call, socket.id) : null;
      if (!call || !peerSocketId || call.status !== 'active') {
        acknowledge?.({ ok: false, error: 'This call is no longer active.' });
        return;
      }
      const now = Date.now();
      while (callSignalsAt.length > 0 && callSignalsAt[0] < now - 60_000) callSignalsAt.shift();
      if (callSignalsAt.length >= 120) {
        acknowledge?.({ ok: false, error: 'Too many call signals. Try again shortly.' });
        return;
      }
      callSignalsAt.push(now);
      io.to(peerSocketId).emit('call:signal', {
        callId: call.callId,
        senderId: socket.data.userId,
        signal: parsed.data.signal
      });
      acknowledge?.({ ok: true });
    });

    socket.on('typing:update', (payload, acknowledge) => {
      const parsed = typingUpdateSchema.safeParse(payload);
      if (!parsed.success) {
        acknowledge?.({ ok: false, error: 'Invalid typing update.' });
        return;
      }
      const room = conversationRoom(parsed.data.conversationId);
      if (!socket.rooms.has(room)) {
        acknowledge?.({ ok: false, error: 'Open this conversation before updating typing status.' });
        return;
      }
      if (!parsed.data.isTyping && typingConversationId !== parsed.data.conversationId) {
        acknowledge?.({ ok: true });
        return;
      }

      if (parsed.data.isTyping && typingConversationId && typingConversationId !== parsed.data.conversationId) {
        socket.to(conversationRoom(typingConversationId)).emit('typing:update', {
          conversationId: typingConversationId,
          userId: socket.data.userId,
          isTyping: false
        });
      }
      typingConversationId = parsed.data.isTyping ? parsed.data.conversationId : null;
      socket.to(room).emit('typing:update', {
        conversationId: parsed.data.conversationId,
        userId: socket.data.userId,
        isTyping: parsed.data.isTyping
      });
      acknowledge?.({ ok: true });
    });

    socket.on('disconnecting', () => {
      if (typingConversationId) {
        socket.to(conversationRoom(typingConversationId)).emit('typing:update', {
          conversationId: typingConversationId,
          userId: socket.data.userId,
          isTyping: false
        });
      }
    });

    socket.on('disconnect', () => {
      const activeCallId = userCalls.get(socket.data.userId);
      if (activeCallId) {
        const activeCall = activeCalls.get(activeCallId);
        if (activeCall && callPeerSocketId(activeCall, socket.id)) {
          finishCall(activeCallId, 'disconnected', socket.id);
        }
      }

      const activeSockets = connectedSockets.get(socket.data.userId);
      activeSockets?.delete(socket.id);
      if (activeSockets && activeSockets.size > 0) return;
      connectedSockets.delete(socket.data.userId);

      callStartAttempts.delete(socket.data.userId);

      const lastSeenAt = new Date();
      const version = nextPresenceVersion(socket.data.userId);
      void prisma.user.update({
        where: { id: socket.data.userId },
        data: { lastSeenAt }
      }).catch((error: unknown) => console.error('Could not persist last-seen time.', error));
      void broadcastPresence(socket.data.userId, lastSeenAt, version)
        .catch((error: unknown) => console.error('Could not publish offline presence.', error));
    });

    socket.on('conversation:join', (payload, acknowledge) => {
      void (async () => {
        const parsed = conversationIdSchema.safeParse(payload?.conversationId);
        if (!parsed.success) {
          acknowledge?.({ ok: false, error: 'Invalid conversation.' });
          return;
        }

        const membership = await prisma.conversationMember.findUnique({
          where: {
            conversationId_userId: {
              conversationId: parsed.data,
              userId: socket.data.userId
            }
          },
          select: { conversationId: true }
        });

        if (!membership) {
          acknowledge?.({ ok: false, error: 'Conversation not found.' });
          return;
        }
        const peer = await prisma.conversationMember.findFirst({
          where: { conversationId: parsed.data, userId: { not: socket.data.userId } },
          select: { userId: true }
        });
        if (!peer || !await hasAcceptedFriendship(socket.data.userId, peer.userId)) {
          acknowledge?.({ ok: false, error: 'An accepted friendship is required to open this conversation.' });
          return;
        }

        await socket.join(conversationRoom(parsed.data));
        acknowledge?.({ ok: true });
      })().catch((error: unknown) => {
        console.error('Could not join chat conversation.', error);
        acknowledge?.({ ok: false, error: 'Could not open this conversation.' });
      });
    });

    socket.on('conversation:leave', (payload) => {
      const parsed = conversationIdSchema.safeParse(payload?.conversationId);
      if (parsed.success) {
        if (typingConversationId === parsed.data) {
          socket.to(conversationRoom(parsed.data)).emit('typing:update', {
            conversationId: parsed.data,
            userId: socket.data.userId,
            isTyping: false
          });
          typingConversationId = null;
        }
        void socket.leave(conversationRoom(parsed.data));
      }
    });

    socket.on('message:send', (payload, acknowledge) => {
      void (async () => {
        const parsed = messageSchema.safeParse(payload);
        if (!parsed.success) {
          acknowledge?.({ ok: false, error: 'Enter a message of up to 4,000 characters.' });
          return;
        }

        const room = conversationRoom(parsed.data.conversationId);
        if (!socket.rooms.has(room)) {
          acknowledge?.({ ok: false, error: 'Open this conversation before sending a message.' });
          return;
        }

        const now = Date.now();
        while (sentAt.length > 0 && sentAt[0] < now - 60_000) sentAt.shift();
        if (sentAt.length >= 60) {
          acknowledge?.({ ok: false, error: 'You are sending messages too quickly.' });
          return;
        }
        sentAt.push(now);

        const member = await prisma.conversationMember.findUnique({
          where: {
            conversationId_userId: {
              conversationId: parsed.data.conversationId,
              userId: socket.data.userId
            }
          },
          select: { conversationId: true }
        });
        if (!member) {
          acknowledge?.({ ok: false, error: 'Conversation not found.' });
          return;
        }
        const peer = await prisma.conversationMember.findFirst({
          where: {
            conversationId: parsed.data.conversationId,
            userId: { not: socket.data.userId }
          },
          select: { userId: true }
        });
        if (!peer || !await hasAcceptedFriendship(socket.data.userId, peer.userId)) {
          acknowledge?.({ ok: false, error: 'An accepted friendship is required to send messages.' });
          return;
        }

        const message = await prisma.$transaction(async (transaction) => {
          const created = await transaction.message.create({
            data: {
              conversationId: parsed.data.conversationId,
              senderId: socket.data.userId,
              body: parsed.data.body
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
            where: { id: parsed.data.conversationId },
            data: { updatedAt: new Date() }
          });
          return created;
        });

        const serialized = serializeMessage(message);
        socket.to(room).emit('message:new', serialized);
        acknowledge?.({ ok: true, message: serialized });
      })().catch((error: unknown) => {
        console.error('Could not send chat message.', error);
        acknowledge?.({ ok: false, error: 'Message could not be sent. Try again.' });
      });
    });
  });

  return io;
}
