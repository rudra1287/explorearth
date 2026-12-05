export type ChatMessage = {
  id: string;
  conversationId: string;
  body: string | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  sender: {
    id: string;
    username: string;
    displayName: string;
  };
  attachment: ChatAttachment | null;
  reactions: Array<{ emoji: string; userId: string }>;
};

export type ChatAttachment = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
};

export type PresenceUpdate = {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
};

export type TypingUpdate = {
  conversationId: string;
  userId: string;
  isTyping: boolean;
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
  caller: ChatMessage['sender'];
};

export type CallEndReason = 'declined' | 'cancelled' | 'ended' | 'disconnected';

export type SocketAck =
  | { ok: true }
  | { ok: false; error: string };

export type CallAck =
  | { ok: true; callId?: string }
  | { ok: false; error: string };

export type SendMessageAck =
  | { ok: true; message: ChatMessage }
  | { ok: false; error: string };

export type TypingAck =
  | { ok: true }
  | { ok: false; error: string };

export interface ClientToServerEvents {
  'presence:sync': () => void;
  'conversation:join': (
    payload: { conversationId: string },
    acknowledge?: (result: SocketAck) => void
  ) => void;
  'conversation:leave': (payload: { conversationId: string }) => void;
  'typing:update': (
    payload: { conversationId: string; isTyping: boolean },
    acknowledge?: (result: TypingAck) => void
  ) => void;
  'message:send': (
    payload: { conversationId: string; body: string },
    acknowledge?: (result: SendMessageAck) => void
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
}

export interface ServerToClientEvents {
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
    reactions: Array<{ emoji: string; userId: string }>;
  }) => void;
  'presence:snapshot': (presence: PresenceUpdate[]) => void;
  'presence:update': (presence: PresenceUpdate) => void;
  'typing:update': (update: TypingUpdate) => void;
  'call:incoming': (call: IncomingCall) => void;
  'call:accepted': (payload: { callId: string }) => void;
  'call:signal': (payload: { callId: string; senderId: string; signal: CallSignal }) => void;
  'call:ended': (payload: { callId: string; reason: CallEndReason }) => void;
}

export interface InterServerEvents {}

export interface SocketData {
  userId: string;
}
