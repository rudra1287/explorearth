import { io, type Socket } from 'socket.io-client';
import { AuthApiError } from './authApi';

export type ChatPeer = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
};

export type ChatMessage = {
  id: string;
  conversationId: string;
  body: string | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  sender: ChatPeer;
  attachment: ChatAttachment | null;
  reactions: MessageReaction[];
};

export type MessageReaction = { emoji: string; userId: string };
export const MESSAGE_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type MessageReactionEmoji = (typeof MESSAGE_REACTIONS)[number];

export type ChatAttachment = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
};

export const MAX_ATTACHMENT_SIZE = 8 * 1024 * 1024;

export type ConversationSummary = {
  id: string;
  peer: ChatPeer;
  latestMessage: {
    id: string;
    body: string;
    senderId: string;
    createdAt: string;
  } | null;
};

export type FriendRequest = {
  id: string;
  user: ChatPeer;
  createdAt: string;
};

export type FriendSearchResult = {
  user: ChatPeer;
  relationship: FriendRelationship;
  requestId: string | null;
};

export type FriendRelationship = 'none' | 'incoming' | 'outgoing' | 'friends';

export type FriendState = {
  friends: ChatPeer[];
  incomingRequests: FriendRequest[];
  outgoingRequests: FriendRequest[];
};

export type FriendPresence = {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
};

export type CallMedia = 'audio' | 'video';

export type CallSignal =
  | { type: 'offer' | 'answer'; sdp: string }
  | {
      type: 'ice-candidate';
      candidate: string;
      sdpMid: string | null;
      sdpMLineIndex: number | null;
      usernameFragment?: string | null;
    };

export type IncomingCall = {
  callId: string;
  conversationId: string;
  media: CallMedia;
  caller: ChatPeer;
};

export type CallEndReason = 'declined' | 'cancelled' | 'ended' | 'disconnected';

type JoinAck = { ok: true } | { ok: false; error: string };
type SendAck = { ok: true; message: ChatMessage } | { ok: false; error: string };
type TypingAck = { ok: true } | { ok: false; error: string };
export type CallAck = { ok: true; callId?: string } | { ok: false; error: string };

type ClientToServerEvents = {
  'presence:sync': () => void;
  'conversation:join': (
    payload: { conversationId: string },
    acknowledge: (result: JoinAck) => void
  ) => void;
  'conversation:leave': (payload: { conversationId: string }) => void;
  'typing:update': (
    payload: { conversationId: string; isTyping: boolean },
    acknowledge?: (result: TypingAck) => void
  ) => void;
  'message:send': (
    payload: { conversationId: string; body: string },
    acknowledge: (result: SendAck) => void
  ) => void;
  'call:start': (
    payload: { conversationId: string; media: CallMedia },
    acknowledge: (result: CallAck) => void
  ) => void;
  'call:accept': (
    payload: { callId: string },
    acknowledge: (result: CallAck) => void
  ) => void;
  'call:end': (
    payload: { callId: string },
    acknowledge?: (result: CallAck) => void
  ) => void;
  'call:signal': (
    payload: { callId: string; signal: CallSignal },
    acknowledge?: (result: CallAck) => void
  ) => void;
};

type ServerToClientEvents = {
  'conversation:created': () => void;
  'conversation:deleted': (payload: { conversationId: string }) => void;
  'friends:updated': () => void;
  'message:new': (message: ChatMessage) => void;
  'message:updated': (message: ChatMessage) => void;
  'message:deleted': (payload: {
    messageId: string;
    conversationId: string;
    deletedAt: string;
  }) => void;
  'message:reactions': (payload: {
    messageId: string;
    conversationId: string;
    reactions: MessageReaction[];
  }) => void;
  'presence:snapshot': (presence: FriendPresence[]) => void;
  'presence:update': (presence: FriendPresence) => void;
  'typing:update': (update: { conversationId: string; userId: string; isTyping: boolean }) => void;
  'call:incoming': (call: IncomingCall) => void;
  'call:accepted': (payload: { callId: string }) => void;
  'call:signal': (payload: { callId: string; senderId: string; signal: CallSignal }) => void;
  'call:ended': (payload: { callId: string; reason: CallEndReason }) => void;
};

export type ChatSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePeer(value: unknown): ChatPeer {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.username !== 'string'
    || typeof value.displayName !== 'string'
    || (value.avatarUrl !== undefined && value.avatarUrl !== null && typeof value.avatarUrl !== 'string')
  ) {
    throw new AuthApiError('The chat service returned an invalid user.', 502);
  }
  return {
    id: value.id,
    username: value.username,
    displayName: value.displayName,
    ...(typeof value.avatarUrl === 'string' || value.avatarUrl === null
      ? { avatarUrl: value.avatarUrl }
      : {})
  };
}

function isMessageReactionEmoji(value: string): value is MessageReactionEmoji {
  return MESSAGE_REACTIONS.some((emoji) => emoji === value);
}

function parseMessage(value: unknown): ChatMessage {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.conversationId !== 'string'
    || (value.body !== null && typeof value.body !== 'string')
    || typeof value.createdAt !== 'string'
    || (value.editedAt !== null && typeof value.editedAt !== 'string')
    || (value.deletedAt !== null && typeof value.deletedAt !== 'string')
    || !Array.isArray(value.reactions)
  ) {
    throw new AuthApiError('The chat service returned an invalid message.', 502);
  }
  const reactions = value.reactions.map((reaction) => {
    if (
      !isRecord(reaction)
      || typeof reaction.emoji !== 'string'
      || !isMessageReactionEmoji(reaction.emoji)
      || typeof reaction.userId !== 'string'
    ) {
      throw new AuthApiError('The chat service returned invalid message reactions.', 502);
    }
    return { emoji: reaction.emoji, userId: reaction.userId };
  });
  let attachment: ChatAttachment | null = null;
  if (value.attachment !== null) {
    const rawAttachment = value.attachment;
    if (
      !isRecord(rawAttachment)
      || typeof rawAttachment.id !== 'string'
      || typeof rawAttachment.fileName !== 'string'
      || typeof rawAttachment.contentType !== 'string'
      || typeof rawAttachment.size !== 'number'
    ) {
      throw new AuthApiError('The chat service returned an invalid attachment.', 502);
    }
    attachment = {
      id: rawAttachment.id,
      fileName: rawAttachment.fileName,
      contentType: rawAttachment.contentType,
      size: rawAttachment.size
    };
  }
  return {
    id: value.id,
    conversationId: value.conversationId,
    body: value.body,
    createdAt: value.createdAt,
    editedAt: value.editedAt,
    deletedAt: value.deletedAt,
    sender: parsePeer(value.sender),
    attachment,
    reactions
  };
}

function parseConversation(value: unknown): ConversationSummary {
  if (!isRecord(value) || typeof value.id !== 'string') {
    throw new AuthApiError('The chat service returned an invalid conversation.', 502);
  }

  let latestMessage: ConversationSummary['latestMessage'] = null;
  if (value.latestMessage !== null) {
    const latest = value.latestMessage;
    if (
      !isRecord(latest)
      || typeof latest.id !== 'string'
      || typeof latest.body !== 'string'
      || typeof latest.senderId !== 'string'
      || typeof latest.createdAt !== 'string'
    ) {
      throw new AuthApiError('The chat service returned an invalid conversation.', 502);
    }
    latestMessage = {
      id: latest.id,
      body: latest.body,
      senderId: latest.senderId,
      createdAt: latest.createdAt
    };
  }

  return { id: value.id, peer: parsePeer(value.peer), latestMessage };
}

function parseFriendRequest(value: unknown): FriendRequest {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.createdAt !== 'string'
  ) {
    throw new AuthApiError('The chat service returned an invalid friend request.', 502);
  }
  return { id: value.id, createdAt: value.createdAt, user: parsePeer(value.user) };
}

function parseFriendSearchResult(value: unknown): FriendSearchResult {
  const relationship = value && isRecord(value) ? value.relationship : null;
  if (
    !isRecord(value)
    || !isFriendRelationship(relationship)
    || (value.requestId !== null && typeof value.requestId !== 'string')
  ) {
    throw new AuthApiError('The chat service returned an invalid search result.', 502);
  }
  return {
    user: parsePeer(value.user),
    relationship,
    requestId: value.requestId
  };
}

function isFriendRelationship(value: unknown): value is FriendRelationship {
  return value === 'none' || value === 'incoming' || value === 'outgoing' || value === 'friends';
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  if (response.status === 204) return null;

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AuthApiError('The chat service returned an invalid response.', response.status);
  }
  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : 'The chat request could not be completed.';
    throw new AuthApiError(message, response.status);
  }
  return payload;
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const payload = await request('/api/chat/conversations');
  if (!isRecord(payload) || !Array.isArray(payload.conversations)) {
    throw new AuthApiError('The chat service returned an invalid conversation list.', 502);
  }
  return payload.conversations.map(parseConversation);
}

export async function fetchMessages(conversationId: string): Promise<ChatMessage[]> {
  const payload = await request(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages`
  );
  if (!isRecord(payload) || !Array.isArray(payload.messages)) {
    throw new AuthApiError('The chat service returned an invalid message history.', 502);
  }
  return payload.messages.map(parseMessage);
}

export async function deleteConversation(
  csrfToken: string,
  conversationId: string
): Promise<void> {
  await request(`/api/chat/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

function parseReactions(value: unknown): MessageReaction[] {
  if (!Array.isArray(value)) {
    throw new AuthApiError('The chat service returned invalid message reactions.', 502);
  }
  return value.map((reaction) => {
    if (
      !isRecord(reaction)
      || typeof reaction.emoji !== 'string'
      || !isMessageReactionEmoji(reaction.emoji)
      || typeof reaction.userId !== 'string'
    ) {
      throw new AuthApiError('The chat service returned invalid message reactions.', 502);
    }
    return { emoji: reaction.emoji, userId: reaction.userId };
  });
}

export async function editMessage(
  csrfToken: string,
  messageId: string,
  body: string
): Promise<ChatMessage> {
  const payload = await request(`/api/chat/messages/${encodeURIComponent(messageId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify({ body })
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned an invalid edited message.', 502);
  }
  return parseMessage(payload.message);
}

export async function deleteMessage(csrfToken: string, messageId: string): Promise<void> {
  await request(`/api/chat/messages/${encodeURIComponent(messageId)}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export async function setMessageReaction(
  csrfToken: string,
  messageId: string,
  emoji: MessageReactionEmoji
): Promise<MessageReaction[]> {
  const payload = await request(
    `/api/chat/messages/${encodeURIComponent(messageId)}/reactions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken
      },
      body: JSON.stringify({ emoji })
    }
  );
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned invalid message reactions.', 502);
  }
  return parseReactions(payload.reactions);
}

export async function removeMessageReaction(
  csrfToken: string,
  messageId: string,
  emoji: MessageReactionEmoji
): Promise<MessageReaction[]> {
  const payload = await request(
    `/api/chat/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`,
    {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': csrfToken }
    }
  );
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned invalid message reactions.', 502);
  }
  return parseReactions(payload.reactions);
}

export async function fetchCallIceServers(): Promise<RTCIceServer[]> {
  const payload = await request('/api/chat/calls/ice-servers');
  if (!isRecord(payload) || !Array.isArray(payload.iceServers)) {
    throw new AuthApiError('The call service returned invalid connection settings.', 502);
  }
  return payload.iceServers.map((value) => {
    if (!isRecord(value)) {
      throw new AuthApiError('The call service returned invalid connection settings.', 502);
    }
    let urls: string | string[];
    if (typeof value.urls === 'string') {
      urls = value.urls;
    } else if (Array.isArray(value.urls) && value.urls.every((url) => typeof url === 'string')) {
      urls = value.urls.filter((url): url is string => typeof url === 'string');
    } else {
      throw new AuthApiError('The call service returned invalid connection settings.', 502);
    }
    if (
      (value.username !== undefined && typeof value.username !== 'string')
      || (value.credential !== undefined && typeof value.credential !== 'string')
    ) {
      throw new AuthApiError('The call service returned invalid connection settings.', 502);
    }
    return {
      urls,
      ...(typeof value.username === 'string' ? { username: value.username } : {}),
      ...(typeof value.credential === 'string' ? { credential: value.credential } : {})
    };
  });
}

export async function uploadAttachment(
  csrfToken: string,
  conversationId: string,
  file: File,
  caption: string
): Promise<ChatMessage> {
  const formData = new FormData();
  formData.append('file', file);
  if (caption.trim()) formData.append('caption', caption.trim());
  const payload = await request(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/attachments`,
    {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfToken },
      body: formData
    }
  );
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned an invalid attachment message.', 502);
  }
  return parseMessage(payload.message);
}

export async function startConversation(
  csrfToken: string,
  username: string
): Promise<ConversationSummary> {
  const payload = await request('/api/chat/conversations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify({ username })
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned an invalid conversation.', 502);
  }
  return parseConversation(payload.conversation);
}

export async function fetchFriends(): Promise<FriendState> {
  const payload = await request('/api/friends');
  if (
    !isRecord(payload)
    || !Array.isArray(payload.friends)
    || !Array.isArray(payload.incomingRequests)
    || !Array.isArray(payload.outgoingRequests)
  ) {
    throw new AuthApiError('The chat service returned an invalid friends list.', 502);
  }
  return {
    friends: payload.friends.map(parsePeer),
    incomingRequests: payload.incomingRequests.map(parseFriendRequest),
    outgoingRequests: payload.outgoingRequests.map(parseFriendRequest)
  };
}

export async function fetchBlockedUsers(): Promise<ChatPeer[]> {
  const payload = await request('/api/friends/blocked');
  if (!isRecord(payload) || !Array.isArray(payload.users)) {
    throw new AuthApiError('The chat service returned an invalid blocked-user list.', 502);
  }
  return payload.users.map(parsePeer);
}

export async function removeFriend(csrfToken: string, peerId: string): Promise<void> {
  await request(`/api/friends/${encodeURIComponent(peerId)}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export async function blockUser(csrfToken: string, peerId: string): Promise<void> {
  await request(`/api/friends/${encodeURIComponent(peerId)}/block`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export async function unblockUser(csrfToken: string, peerId: string): Promise<void> {
  await request(`/api/friends/${encodeURIComponent(peerId)}/block`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export async function searchPeople(query: string): Promise<FriendSearchResult[]> {
  const payload = await request(`/api/friends/search?q=${encodeURIComponent(query)}`);
  if (!isRecord(payload) || !Array.isArray(payload.results)) {
    throw new AuthApiError('The chat service returned invalid search results.', 502);
  }
  return payload.results.map(parseFriendSearchResult);
}

export async function sendFriendRequest(csrfToken: string, username: string): Promise<FriendRequest> {
  const payload = await request('/api/friends/requests', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify({ username })
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned an invalid friend request.', 502);
  }
  return parseFriendRequest(payload.request);
}

export async function acceptFriendRequest(csrfToken: string, requestId: string): Promise<ChatPeer> {
  const payload = await request(`/api/friends/requests/${encodeURIComponent(requestId)}/accept`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken }
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The chat service returned an invalid friend.', 502);
  }
  return parsePeer(payload.friend);
}

export async function deleteFriendRequest(csrfToken: string, requestId: string): Promise<void> {
  await request(`/api/friends/requests/${encodeURIComponent(requestId)}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export function connectChatSocket(): ChatSocket {
  return io({
    path: '/api/socket.io',
    withCredentials: true
  });
}
