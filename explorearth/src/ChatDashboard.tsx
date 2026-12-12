import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ChangeEvent, type FormEvent, type KeyboardEvent
} from 'react';
import {
  ArrowLeft, Check, FileDown, LoaderCircle, MessageCircle, Mic, Paperclip, Pencil, Phone,
  Plus, Search, Send, Square, Trash2, UserPlus, UserRound, UsersRound, Video, X, Info
} from 'lucide-react';
import {
  AuthApiError,
  MAX_PROFILE_IMAGE_SIZE,
  fetchUserProfile,
  removeProfilePhoto,
  updateUserProfile,
  uploadProfilePhoto,
  type AuthUser
} from './authApi';
import CallOverlay from './CallOverlay';
import AudioMessagePlayer from './AudioMessagePlayer';
import {
  connectChatSocket,
  deleteConversation,
  deleteMessage,
  editMessage,
  fetchConversations,
  fetchMessages,
  MAX_ATTACHMENT_SIZE,
  MESSAGE_REACTIONS,
  removeMessageReaction,
  setMessageReaction,
  uploadAttachment,
  type ChatMessage,
  type MessageReactionEmoji,
  type ConversationSummary,
  type FriendPresence,
  type ChatSocket
} from './chatApi';
import { useAudioVideoCall } from './useAudioVideoCall';
import { useVoiceRecorder } from './useVoiceRecorder';
import PrivateNavigation from './PrivateNavigation';
import './ChatDashboard.css';

type Props = {
  user: AuthUser;
  csrfToken: string;
  authBusy: boolean;
  activeSection?: 'chats' | 'calls';
  onSignOut: () => void;
  onProfileUpdated: (user: AuthUser) => void;
  onNavigate: (path: string) => void;
};

type DeleteConfirmation =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'conversation'; conversationId: string };

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
}

function timeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function fileSizeLabel(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function durationLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function messagePreview(message: Pick<ChatMessage, 'body' | 'attachment'>): string {
  if (message.body) return message.body;
  if (message.attachment?.contentType.startsWith('audio/')) return 'Voice message';
  return `Attachment: ${message.attachment?.fileName ?? 'File'}`;
}

function attachmentUrl(id: string): string {
  return `/api/chat/attachments/${encodeURIComponent(id)}`;
}

function dateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
}

function presenceLabel(presence: FriendPresence | undefined): string {
  if (!presence?.online && !presence?.lastSeenAt) return presence ? 'Offline' : 'Status unavailable';
  if (presence.online) return 'Online';
  const date = new Date(presence.lastSeenAt ?? '');
  if (Number.isNaN(date.getTime())) return 'Offline';
  return `Last seen ${date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })}`;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof AuthApiError) return error.message;
  return 'The chat service is unavailable. Try again shortly.';
}

function mergeMessage(current: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  if (current.some((message) => message.id === incoming.id)) return current;
  return [...current, incoming].sort(
    (first, second) => Date.parse(first.createdAt) - Date.parse(second.createdAt)
  );
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const messages = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort(
    (first, second) => Date.parse(first.createdAt) - Date.parse(second.createdAt)
  );
}

function Avatar({
  name,
  presence,
  imageUrl
}: {
  name: string;
  presence?: FriendPresence;
  imageUrl?: string | null;
}) {
  const presenceClass = presence
    ? ` has-presence${presence.online ? ' is-online' : ''}`
    : '';
  return (
    <span
      className={`chat-avatar${presenceClass}`}
      title={presence ? presenceLabel(presence) : undefined}
      aria-hidden="true"
    >
      {initials(name) || <UserRound size={17} />}
      {imageUrl && (
        <img
          src={imageUrl}
          alt=""
          onError={(event) => event.currentTarget.remove()}
        />
      )}
    </span>
  );
}

function CallsWorkspace({
  conversations,
  friendPresence,
  connected,
  loading,
  error,
  callActive,
  onStartCall
}: {
  conversations: ConversationSummary[];
  friendPresence: Record<string, FriendPresence>;
  connected: boolean;
  loading: boolean;
  error: string;
  callActive: boolean;
  onStartCall: (conversation: ConversationSummary, media: 'audio' | 'video') => void;
}) {
  const onlineCount = conversations.filter(
    (conversation) => friendPresence[conversation.peer.id]?.online
  ).length;

  return (
    <div className="calls-workspace">
      <header className="calls-workspace-header">
        <span>STAY IN TOUCH</span>
        <h1>Calls</h1>
        <p>Start a private voice or video call with a friend.</p>
        <div className={`calls-live-status${connected ? ' online' : ''}`}>
          <i />
          {connected ? 'Live calling is ready' : 'Connecting to calling…'}
        </div>
      </header>

      {error && <p className="calls-workspace-error" role="alert">{error}</p>}

      <section className="calls-contacts" aria-labelledby="calls-contacts-heading">
        <header>
          <div>
            <h2 id="calls-contacts-heading">Call a friend</h2>
            <p>Choose someone from your conversations.</p>
          </div>
          <span>{onlineCount} online</span>
        </header>

        {loading ? (
          <div className="calls-empty-state">
            <LoaderCircle className="loading-icon" size={20} />
            Loading your contacts…
          </div>
        ) : conversations.length === 0 ? (
          <div className="calls-empty-state">
            <Phone size={23} />
            <strong>No call contacts yet</strong>
            <span>Add a friend and start a conversation to call them.</span>
          </div>
        ) : (
          <div className="calls-contact-list">
            {conversations.map((conversation) => {
              const presence = friendPresence[conversation.peer.id];
              const online = Boolean(presence?.online);
              return (
                <article className="calls-contact" key={conversation.id}>
                  <Avatar
                    name={conversation.peer.displayName}
                    presence={presence}
                    imageUrl={conversation.peer.avatarUrl}
                  />
                  <div className="calls-contact-copy">
                    <strong>{conversation.peer.displayName}</strong>
                    <span>@{conversation.peer.username}</span>
                    <small className={online ? 'online' : ''}>
                      {presenceLabel(presence)}
                    </small>
                  </div>
                  <div className="calls-contact-actions">
                    <button
                      type="button"
                      onClick={() => onStartCall(conversation, 'audio')}
                      disabled={!connected || !online || callActive}
                      aria-label={`Start audio call with ${conversation.peer.displayName}`}
                      title={online ? 'Start audio call' : 'Friend is offline'}
                    >
                      <Phone size={17} />
                      <span>Audio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(conversation, 'video')}
                      disabled={!connected || !online || callActive}
                      aria-label={`Start video call with ${conversation.peer.displayName}`}
                      title={online ? 'Start video call' : 'Friend is offline'}
                    >
                      <Video size={17} />
                      <span>Video</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default function ChatDashboard({
  user,
  csrfToken,
  authBusy,
  activeSection = 'chats',
  onSignOut,
  onProfileUpdated,
  onNavigate
}: Props) {
  const callsPage = activeSection === 'calls';
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('conversation')
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadedConversationId, setLoadedConversationId] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedIsVoiceMessage, setSelectedIsVoiceMessage] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [reactionPickerId, setReactionPickerId] = useState<string | null>(null);
  const [messageActionId, setMessageActionId] = useState<string | null>(null);
  const [conversationDeleting, setConversationDeleting] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState<DeleteConfirmation | null>(null);
  const [conversationInfoOpen, setConversationInfoOpen] = useState(false);
  const [conversationQuery, setConversationQuery] = useState('');
  const [conversationSearch, setConversationSearch] = useState('');
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState({ displayName: user.displayName, bio: user.bio });
  const [profilePhoto, setProfilePhoto] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [peerProfile, setPeerProfile] = useState<AuthUser | null>(null);
  const [peerProfileError, setPeerProfileError] = useState('');
  const [error, setError] = useState('');
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [friendPresence, setFriendPresence] = useState<Record<string, FriendPresence>>({});
  const [typingConversationId, setTypingConversationId] = useState<string | null>(null);
  const [chatSocket, setChatSocket] = useState<ChatSocket | null>(null);
  const socketRef = useRef<ChatSocket | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const messageEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const profilePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const photoPreviewUrl = useMemo(
    () => profilePhoto ? URL.createObjectURL(profilePhoto) : null,
    [profilePhoto]
  );
  const handleVoiceMessageRecorded = useCallback((file: File) => {
    setSelectedFile(file);
    setSelectedIsVoiceMessage(true);
    setError('');
  }, []);
  const voiceRecorder = useVoiceRecorder(handleVoiceMessageRecorded);
  const sendTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingConversationRef = useRef<string | null>(null);
  const activeConversation = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const visibleConversations = useMemo(() => {
    const query = conversationQuery.trim().toLocaleLowerCase();
    if (!query) return conversations;
    return conversations.filter((conversation) => (
      `${conversation.peer.displayName} ${conversation.peer.username} ${conversation.latestMessage?.body ?? ''}`
        .toLocaleLowerCase()
        .includes(query)
    ));
  }, [conversationQuery, conversations]);
  const onlineConversations = useMemo(
    () => conversations.filter((conversation) => friendPresence[conversation.peer.id]?.online),
    [conversations, friendPresence]
  );
  const sharedAttachments = messages.filter((message) => message.attachment);
  const searchResults = conversationSearch.trim()
    ? messages.filter((message) => {
        const query = conversationSearch.trim().toLocaleLowerCase();
        return !message.deletedAt && (
          message.body?.toLocaleLowerCase().includes(query)
          || message.attachment?.fileName.toLocaleLowerCase().includes(query)
        );
      }).slice(-8).reverse()
    : [];
  const audioVideoCall = useAudioVideoCall(chatSocket);

  const removeConversationLocally = useCallback((conversationId: string) => {
    setConversations((current) => current.filter((conversation) => conversation.id !== conversationId));
    setMessages((current) => current.filter((message) => message.conversationId !== conversationId));
    if (selectedIdRef.current === conversationId) {
      socketRef.current?.emit('conversation:leave', { conversationId });
      selectedIdRef.current = null;
      setSelectedId(null);
      setLoadedConversationId(null);
      setConversationInfoOpen(false);
      setConversationSearch('');
      setEditingMessageId(null);
      setReactionPickerId(null);
    }
    setDeleteConfirmation((current) => {
      if (current?.kind === 'conversation' && current.conversationId === conversationId) return null;
      if (current?.kind === 'message' && current.message.conversationId === conversationId) return null;
      return current;
    });
    setError('');
  }, []);

  useEffect(() => () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  }, [photoPreviewUrl]);

  useEffect(() => {
    const peerUserId = activeConversation?.peer.id;
    if (!conversationInfoOpen || !peerUserId) return;
    let active = true;
    void fetchUserProfile(peerUserId)
      .then((profile) => {
        if (active) {
          setPeerProfile(profile);
          setPeerProfileError('');
        }
      })
      .catch((requestError: unknown) => {
        if (active) setPeerProfileError(getErrorMessage(requestError));
      });
    return () => { active = false; };
  }, [conversationInfoOpen, activeConversation?.peer.id]);

  const refreshConversations = useCallback(async () => {
    try {
      const result = await fetchConversations();
      setConversations(result);
      setSelectedId((current) => (
        current && result.some((conversation) => conversation.id === current)
          ? current
          : null
      ));
      setError('');
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setLoadingConversations(false);
    }
  }, []);

  const stopTypingIndicator = useCallback((conversationId = typingConversationRef.current) => {
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = null;
    if (!conversationId || typingConversationRef.current !== conversationId) return;
    const socket = socketRef.current;
    if (socket?.connected) socket.emit('typing:update', { conversationId, isTyping: false });
    typingConversationRef.current = null;
  }, []);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('conversation')) return;
    url.searchParams.delete('conversation');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
  }, []);

  function jumpToMessage(messageId: string) {
    const element = document.getElementById(`chat-message-${messageId}`);
    element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    element?.focus({ preventScroll: true });
  }

  useEffect(() => {
    void Promise.resolve().then(refreshConversations);

    const socket = connectChatSocket();
    socketRef.current = socket;
    socket.on('connect', () => {
      setConnected(true);
      setChatSocket(socket);
      setError('');
      socket.emit('presence:sync');
    });
    socket.on('disconnect', () => {
      setConnected(false);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
      typingConversationRef.current = null;
    });
    socket.on('connect_error', () => {
      setConnected(false);
      setError('Live connection unavailable. Check that the backend is running.');
    });
    socket.on('conversation:created', () => void refreshConversations());
    socket.on('conversation:deleted', ({ conversationId }) => {
      removeConversationLocally(conversationId);
    });
    socket.on('friends:updated', () => {
      void refreshConversations();
      socket.emit('presence:sync');
    });
    socket.on('presence:snapshot', (presence) => {
      setFriendPresence(Object.fromEntries(presence.map((item) => [item.userId, item])));
    });
    socket.on('presence:update', (presence) => {
      setFriendPresence((current) => ({ ...current, [presence.userId]: presence }));
    });
    socket.on('typing:update', (update) => {
      if (update.userId === user.id) return;
      setTypingConversationId((current) => (
        update.isTyping
          ? update.conversationId
          : current === update.conversationId ? null : current
      ));
    });
    socket.on('message:new', (message) => {
      setConversations((current) => {
        const found = current.some((conversation) => conversation.id === message.conversationId);
        if (!found) {
          void refreshConversations();
          return current;
        }
        return current
          .map((conversation) => conversation.id === message.conversationId
            ? {
                ...conversation,
                latestMessage: {
                  id: message.id,
                  body: messagePreview(message),
                  senderId: message.sender.id,
                  createdAt: message.createdAt
                }
              }
            : conversation)
          .sort((first, second) => (
            Date.parse(second.latestMessage?.createdAt ?? '')
            - Date.parse(first.latestMessage?.createdAt ?? '')
          ));
      });
      if (selectedIdRef.current === message.conversationId) {
        setMessages((current) => mergeMessage(current, message));
      }
    });
    socket.on('message:updated', (message) => {
      setMessages((current) => current.map((item) => item.id === message.id ? message : item));
      void refreshConversations();
    });
    socket.on('message:deleted', ({ messageId, conversationId, deletedAt }) => {
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, body: null, attachment: null, deletedAt, reactions: [] }
        : message));
      if (conversationId === selectedIdRef.current) void refreshConversations();
    });
    socket.on('message:reactions', ({ messageId, reactions }) => {
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, reactions }
        : message));
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      if (sendTimeoutRef.current) clearTimeout(sendTimeoutRef.current);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [refreshConversations, removeConversationLocally, user.id]);

  useEffect(() => {
    if (typingConversationRef.current && typingConversationRef.current !== selectedId) {
      stopTypingIndicator();
    }
    if (!selectedId) return;

    let active = true;
    const conversationId = selectedId;
    const socket = socketRef.current;
    const joinConversation = () => {
      socket?.emit('conversation:join', { conversationId }, (result) => {
        if (!result.ok && active) setError(result.error);
      });
    };
    const leaveConversation = () => socket?.emit('conversation:leave', { conversationId });

    socket?.on('connect', joinConversation);
    if (socket?.connected) joinConversation();

    void fetchMessages(conversationId)
      .then((result) => {
        if (!active) return;
        setMessages((current) => mergeMessages(
          current.filter((message) => message.conversationId === conversationId),
          result
        ));
        setLoadedConversationId(conversationId);
      })
      .catch((requestError: unknown) => {
        if (active) setError(getErrorMessage(requestError));
      });

    return () => {
      active = false;
      socket?.off('connect', joinConversation);
      if (socket?.connected) leaveConversation();
    };
  }, [selectedId, stopTypingIndicator]);

  useEffect(() => {
    if (loadedConversationId === selectedId) {
      messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, loadedConversationId, selectedId]);

  function handleMessageChange(value: string) {
    setMessageText(value);
    const conversationId = activeConversation?.id;
    const socket = socketRef.current;
    if (!conversationId || !socket?.connected) {
      if (!value.trim()) stopTypingIndicator();
      return;
    }

    if (!value.trim()) {
      stopTypingIndicator(conversationId);
      return;
    }
    if (typingConversationRef.current !== conversationId) {
      if (typingConversationRef.current) stopTypingIndicator();
      typingConversationRef.current = conversationId;
      socket.emit('typing:update', { conversationId, isTyping: true });
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      stopTypingIndicator(conversationId);
    }, 1800);
  }

  function handleSendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedFile && activeConversation) {
      void sendAttachment(selectedFile, activeConversation.id);
      return;
    }
    const body = messageText.trim();
    if (!body || !activeConversation) return;
    stopTypingIndicator(activeConversation.id);

    const socket = socketRef.current;
    if (!socket?.connected) {
      setError('Live connection unavailable. Your message has not been sent.');
      return;
    }

    setSending(true);
    setError('');
    if (sendTimeoutRef.current) clearTimeout(sendTimeoutRef.current);
    sendTimeoutRef.current = setTimeout(() => {
      setSending(false);
      setError('The message could not be confirmed. Check your connection and try again.');
    }, 10_000);

    socket.emit(
      'message:send',
      { conversationId: activeConversation.id, body },
      (result) => {
        if (sendTimeoutRef.current) clearTimeout(sendTimeoutRef.current);
        sendTimeoutRef.current = null;
        setSending(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }

        setMessages((current) => mergeMessage(current, result.message));
        setMessageText('');
        setConversations((current) => current
          .map((conversation) => conversation.id === activeConversation.id
            ? {
                ...conversation,
                latestMessage: {
                  id: result.message.id,
                  body: messagePreview(result.message),
                  senderId: user.id,
                  createdAt: result.message.createdAt
                }
              }
            : conversation)
          .sort((first, second) => (
            Date.parse(second.latestMessage?.createdAt ?? '')
            - Date.parse(first.latestMessage?.createdAt ?? '')
          )));
      }
    );
  }

  async function sendAttachment(file: File, conversationId: string) {
    setSending(true);
    setError('');
    try {
      const message = await uploadAttachment(csrfToken, conversationId, file, messageText);
      setMessages((current) => mergeMessage(current, message));
      if (selectedIdRef.current === conversationId) {
        setMessageText('');
        setSelectedFile(null);
        setSelectedIsVoiceMessage(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
      setConversations((current) => current
        .map((conversation) => conversation.id === conversationId
          ? {
              ...conversation,
              latestMessage: {
                id: message.id,
                body: messagePreview(message),
                senderId: user.id,
                createdAt: message.createdAt
              }
            }
          : conversation)
        .sort((first, second) => (
          Date.parse(second.latestMessage?.createdAt ?? '')
          - Date.parse(first.latestMessage?.createdAt ?? '')
        )));
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setSending(false);
    }
  }

  async function handleEditMessage(message: ChatMessage) {
    setMessageActionId(message.id);
    setError('');
    try {
      const updated = await editMessage(csrfToken, message.id, editDraft);
      setMessages((current) => current.map((item) => item.id === updated.id ? updated : item));
      setEditingMessageId(null);
      setEditDraft('');
      await refreshConversations();
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setMessageActionId(null);
    }
  }

  function handleDeleteMessage(message: ChatMessage) {
    setDeleteConfirmation({ kind: 'message', message });
  }

  function handleDeleteConversation() {
    const conversationId = activeConversation?.id;
    if (!conversationId || conversationDeleting) return;
    setDeleteConfirmation({ kind: 'conversation', conversationId });
  }

  async function confirmDelete() {
    const confirmation = deleteConfirmation;
    if (!confirmation) return;
    setError('');

    if (confirmation.kind === 'message') {
      const { message } = confirmation;
      setMessageActionId(message.id);
      try {
        await deleteMessage(csrfToken, message.id);
        setMessages((current) => current.map((item) => item.id === message.id
          ? {
              ...item,
              body: null,
              attachment: null,
              deletedAt: new Date().toISOString(),
              reactions: []
            }
          : item));
        setDeleteConfirmation(null);
        await refreshConversations();
      } catch (requestError) {
        setError(getErrorMessage(requestError));
        setDeleteConfirmation(null);
      } finally {
        setMessageActionId(null);
      }
      return;
    }

    setConversationDeleting(true);
    try {
      await deleteConversation(csrfToken, confirmation.conversationId);
      removeConversationLocally(confirmation.conversationId);
      setDeleteConfirmation(null);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      setDeleteConfirmation(null);
    } finally {
      setConversationDeleting(false);
    }
  }

  async function handleReaction(message: ChatMessage, emoji: MessageReactionEmoji) {
    const alreadyReacted = message.reactions.some(
      (reaction) => reaction.emoji === emoji && reaction.userId === user.id
    );
    setMessageActionId(message.id);
    setError('');
    try {
      const reactions = alreadyReacted
        ? await removeMessageReaction(csrfToken, message.id, emoji)
        : await setMessageReaction(csrfToken, message.id, emoji);
      setMessages((current) => current.map((item) => item.id === message.id
        ? { ...item, reactions }
        : item));
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setMessageActionId(null);
    }
  }

  function handleProfilePhotoSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    if (file.size > MAX_PROFILE_IMAGE_SIZE) {
      setProfileError('Profile photos must be 2 MB or smaller.');
      event.currentTarget.value = '';
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setProfileError('Choose a PNG, JPEG, or WebP profile photo.');
      event.currentTarget.value = '';
      return;
    }
    setProfilePhoto(file);
    setRemovePhoto(false);
    setProfileError('');
  }

  async function handleProfileSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileSaving(true);
    setProfileError('');
    try {
      let updatedProfile = await updateUserProfile(csrfToken, profileDraft);
      onProfileUpdated(updatedProfile);

      if (profilePhoto) {
        updatedProfile = await uploadProfilePhoto(csrfToken, profilePhoto);
        onProfileUpdated(updatedProfile);
      } else if (removePhoto) {
        updatedProfile = await removeProfilePhoto(csrfToken);
        onProfileUpdated(updatedProfile);
      }

      setProfileEditorOpen(false);
      setProfilePhoto(null);
      setRemovePhoto(false);
    } catch (requestError) {
      setProfileError(getErrorMessage(requestError));
    } finally {
      setProfileSaving(false);
    }
  }

  function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_SIZE) {
      setSelectedFile(null);
      setSelectedIsVoiceMessage(false);
      setError('Attachments must be 8 MB or smaller.');
      event.currentTarget.value = '';
      return;
    }
    setSelectedFile(file);
    setSelectedIsVoiceMessage(false);
    voiceRecorder.cancel();
    setError('');
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function handleConversationSelect(conversationId: string) {
    if (conversationId !== selectedId) {
      voiceRecorder.cancel();
      setSelectedFile(null);
      setSelectedIsVoiceMessage(false);
      setEditingMessageId(null);
      setReactionPickerId(null);
      setConversationInfoOpen(false);
      setConversationSearch('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    setSelectedId(conversationId);
    setError('');
  }

  return (
    <main className={`chat-layout${selectedId ? ' has-selection' : ''}${conversationInfoOpen && activeConversation ? ' has-info' : ''}${callsPage ? ' calls-section' : ''}`}>
      <PrivateNavigation
        user={user}
        active={activeSection}
        authBusy={authBusy}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
        className="chat-private-sidebar"
      >
        <div className="chat-sidebar-content">
          <div className="chat-inbox-heading">
            <div>
              <span>YOUR INBOX</span>
              <strong>Messages</strong>
            </div>
            <span className="chat-inbox-count" aria-label={`${conversations.length} conversations`}>
              {conversations.length}
            </span>
          </div>
          <label className="chat-conversation-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={conversationQuery}
              onChange={(event) => setConversationQuery(event.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
            />
            {conversationQuery && (
              <button
                type="button"
                onClick={() => setConversationQuery('')}
                aria-label="Clear conversation search"
              >
                <X size={14} />
              </button>
            )}
          </label>
          <div className="chat-sidebar-shortcuts" aria-label="Friends">
            <button type="button" onClick={() => onNavigate('/friends?tab=requests')}>
              <UsersRound size={15} />
              Friend requests
            </button>
            <button type="button" onClick={() => onNavigate('/friends')}>
              <UserPlus size={15} />
              Find people
            </button>
          </div>
          <section className="chat-online-section" aria-label="Contacts currently online">
            <div className="chat-online-heading">
              <span>Online now</span>
              <span className="chat-online-count">{onlineConversations.length}</span>
            </div>
            {onlineConversations.length ? (
              <div className="chat-online-list">
                {onlineConversations.map((conversation) => (
                  <button
                    className="chat-online-contact"
                    key={conversation.id}
                    type="button"
                    onClick={() => handleConversationSelect(conversation.id)}
                    title={`Message ${conversation.peer.displayName}`}
                    aria-label={`Message ${conversation.peer.displayName}, online`}
                  >
                    <Avatar
                      name={conversation.peer.displayName}
                      presence={friendPresence[conversation.peer.id]}
                      imageUrl={conversation.peer.avatarUrl}
                    />
                    <span>{conversation.peer.displayName}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="chat-online-empty">
                {connected ? 'No conversation contacts online right now.' : 'Syncing live presence…'}
              </p>
            )}
          </section>
          <div className="chat-list-heading">
            <span>Recent conversations</span>
          </div>

          <div className="chat-conversation-list">
            {loadingConversations ? (
              <div className="chat-list-loading"><LoaderCircle className="loading-icon" size={16} /> Loading chats…</div>
            ) : visibleConversations.length === 0 ? (
              <div className="chat-list-empty">
                <MessageCircle size={20} />
                <p>{conversations.length ? 'No matching conversations.' : 'No conversations yet.'}</p>
                <span>
                  {conversations.length
                    ? 'Try another name or message.'
                    : 'Add a friend, then start a conversation.'}
                </span>
              </div>
            ) : visibleConversations.map((conversation) => (
              <button
                className={`chat-conversation${conversation.id === selectedId ? ' active' : ''}`}
                key={conversation.id}
                type="button"
                onClick={() => handleConversationSelect(conversation.id)}
              >
                <Avatar
                  name={conversation.peer.displayName}
                  presence={friendPresence[conversation.peer.id]}
                  imageUrl={conversation.peer.avatarUrl}
                />
                <span className="conversation-copy">
                  <strong>{conversation.peer.displayName}</strong>
                  <span>{conversation.latestMessage?.body ?? `@${conversation.peer.username}`}</span>
                </span>
                <time>{conversation.latestMessage ? timeLabel(conversation.latestMessage.createdAt) : ''}</time>
              </button>
            ))}
          </div>
          {error && <p className="chat-sidebar-error" role="alert">{error}</p>}
        </div>
      </PrivateNavigation>

      <section className="chat-thread">
        {callsPage ? (
          <CallsWorkspace
            conversations={conversations}
            friendPresence={friendPresence}
            connected={connected}
            loading={loadingConversations}
            error={error}
            callActive={Boolean(audioVideoCall.call)}
            onStartCall={(conversation, media) => {
              audioVideoCall.startCall(conversation.id, conversation.peer, media);
            }}
          />
        ) : activeConversation ? (
          <>
            <header className="chat-thread-header">
              <button
                className="chat-back"
                type="button"
                onClick={() => {
                  voiceRecorder.cancel();
                  setSelectedFile(null);
                  setSelectedIsVoiceMessage(false);
                  setEditingMessageId(null);
                  setReactionPickerId(null);
                  setConversationInfoOpen(false);
                  setConversationSearch('');
                  if (fileInputRef.current) fileInputRef.current.value = '';
                  setSelectedId(null);
                }}
                aria-label="Back to conversations"
              >
                <ArrowLeft size={18} />
              </button>
              <Avatar
                name={activeConversation.peer.displayName}
                presence={friendPresence[activeConversation.peer.id]}
                imageUrl={activeConversation.peer.avatarUrl}
              />
              <div className="chat-peer-info">
                <strong>{activeConversation.peer.displayName}</strong>
                <span>@{activeConversation.peer.username}</span>
                <span className={`chat-peer-presence${friendPresence[activeConversation.peer.id]?.online ? ' online' : ''}`}>
                  <i />
                  {presenceLabel(friendPresence[activeConversation.peer.id])}
                </span>
              </div>
              <div className={`chat-connection${connected ? ' online' : ''}`}>
                <span />
                {connected ? 'Live' : 'Connecting'}
              </div>
              <div className="chat-call-actions" aria-label="Start a call">
                <button
                  type="button"
                  onClick={() => audioVideoCall.startCall(activeConversation.id, activeConversation.peer, 'audio')}
                  disabled={!connected || !friendPresence[activeConversation.peer.id]?.online || Boolean(audioVideoCall.call)}
                  aria-label={`Start audio call with ${activeConversation.peer.displayName}`}
                  title="Audio call"
                >
                  <Phone size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => audioVideoCall.startCall(activeConversation.id, activeConversation.peer, 'video')}
                  disabled={!connected || !friendPresence[activeConversation.peer.id]?.online || Boolean(audioVideoCall.call)}
                  aria-label={`Start video call with ${activeConversation.peer.displayName}`}
                  title="Video call"
                >
                  <Video size={16} />
                </button>
              </div>
              <button
                className="chat-info-toggle"
                type="button"
                onClick={() => setConversationInfoOpen((current) => !current)}
                aria-label={conversationInfoOpen ? 'Close conversation details' : 'Conversation details'}
                aria-pressed={conversationInfoOpen}
                title="Conversation details"
              >
                <Info size={17} />
              </button>
            </header>

            <div className="chat-message-list" role="log" aria-live="polite" aria-label="Messages">
              {loadedConversationId !== selectedId ? (
                <div className="chat-list-loading"><LoaderCircle className="loading-icon" size={18} /> Loading messages…</div>
              ) : messages.length === 0 ? (
                <div className="chat-empty-thread">
                  <Avatar
                    name={activeConversation.peer.displayName}
                    presence={friendPresence[activeConversation.peer.id]}
                    imageUrl={activeConversation.peer.avatarUrl}
                  />
                  <strong>This is the start of your conversation.</strong>
                  <span>Send a message to {activeConversation.peer.displayName}.</span>
                </div>
              ) : messages.map((message, index) => {
                const currentDate = dateLabel(message.createdAt);
                const previousMessage = messages[index - 1];
                const showDate = !previousMessage
                  || dateLabel(previousMessage.createdAt) !== currentDate;
                const sentByMe = message.sender.id === user.id;
                const deleted = Boolean(message.deletedAt);
                const reactionCounts = MESSAGE_REACTIONS.map((emoji) => ({
                  emoji,
                  userIds: message.reactions
                    .filter((reaction) => reaction.emoji === emoji)
                    .map((reaction) => reaction.userId)
                })).filter((reaction) => reaction.userIds.length > 0);
                return (
                  <div className="chat-message-group" key={message.id}>
                    {showDate && <div className="chat-date-separator"><span>{currentDate}</span></div>}
                    <article
                      id={`chat-message-${message.id}`}
                      tabIndex={-1}
                      className={`chat-message${sentByMe ? ' sent' : ' received'}${deleted ? ' deleted' : ''}`}
                    >
                      {!sentByMe && <strong>{message.sender.displayName}</strong>}
                      {deleted ? (
                        <p className="chat-deleted-copy">This message was deleted.</p>
                      ) : editingMessageId === message.id ? (
                        <form
                          className="chat-edit-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void handleEditMessage(message);
                          }}
                        >
                          <textarea
                            autoFocus
                            maxLength={4000}
                            value={editDraft}
                            onChange={(event) => setEditDraft(event.target.value)}
                            aria-label="Edit message"
                          />
                          <div>
                            <button
                              className="chat-edit-save"
                              type="submit"
                              disabled={!editDraft.trim() || messageActionId === message.id}
                            >
                              {messageActionId === message.id
                                ? <LoaderCircle className="loading-icon" size={14} />
                                : <Check size={14} />}
                              Save
                            </button>
                            <button
                              className="chat-edit-cancel"
                              type="button"
                              onClick={() => {
                                setEditingMessageId(null);
                                setEditDraft('');
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          {message.attachment && (
                            message.attachment.contentType.startsWith('image/') ? (
                              <a
                                className="chat-image-attachment"
                                href={attachmentUrl(message.attachment.id)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <img
                                  src={attachmentUrl(message.attachment.id)}
                                  alt={message.attachment.fileName}
                                  loading="lazy"
                                />
                              </a>
                            ) : message.attachment.contentType.startsWith('audio/') ? (
                              <AudioMessagePlayer
                                key={message.attachment.id}
                                src={attachmentUrl(message.attachment.id)}
                                fileName={message.attachment.fileName}
                                size={message.attachment.size}
                              />
                            ) : (
                              <a
                                className="chat-file-attachment"
                                href={attachmentUrl(message.attachment.id)}
                                download={message.attachment.fileName}
                              >
                                <FileDown size={17} />
                                <span>{message.attachment.fileName}</span>
                                <small>{fileSizeLabel(message.attachment.size)}</small>
                              </a>
                            )
                          )}
                          {message.body && <p>{message.body}</p>}
                          <div className="chat-message-actions">
                            <div className="chat-message-reactions">
                              {reactionCounts.map(({ emoji, userIds }) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  className={`chat-reaction-chip${userIds.includes(user.id) ? ' active' : ''}`}
                                  onClick={() => void handleReaction(message, emoji)}
                                  disabled={messageActionId === message.id}
                                  aria-label={`${emoji} reaction, ${userIds.length}; ${userIds.includes(user.id) ? 'remove yours' : 'add yours'}`}
                                  title={`${userIds.length} reaction${userIds.length === 1 ? '' : 's'}`}
                                >
                                  <span>{emoji}</span>
                                  <small>{userIds.length}</small>
                                </button>
                              ))}
                            </div>
                            <div className="chat-message-tools">
                              {sentByMe && message.body !== null && (
                                <button
                                  type="button"
                                  aria-label="Edit message"
                                  title="Edit message"
                                  disabled={Boolean(messageActionId)}
                                  onClick={() => {
                                    setEditingMessageId(message.id);
                                    setEditDraft(message.body ?? '');
                                    setReactionPickerId(null);
                                  }}
                                >
                                  <Pencil size={14} />
                                </button>
                              )}
                              {sentByMe && (
                                <button
                                  type="button"
                                  aria-label={message.attachment?.contentType.startsWith('image/')
                                    ? 'Delete image for everyone'
                                    : 'Delete message for everyone'}
                                  title={message.attachment?.contentType.startsWith('image/')
                                    ? 'Delete image for everyone'
                                    : 'Delete for everyone'}
                                  disabled={Boolean(messageActionId)}
                                  onClick={() => void handleDeleteMessage(message)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="chat-reaction-add"
                                aria-label="Add a reaction"
                                aria-expanded={reactionPickerId === message.id}
                                title="Add a reaction"
                                disabled={Boolean(messageActionId)}
                                onClick={() => setReactionPickerId((current) => (
                                  current === message.id ? null : message.id
                                ))}
                              >
                                <Plus size={14} />
                              </button>
                              {reactionPickerId === message.id && (
                                <div className="chat-reaction-picker" role="group" aria-label="Choose a reaction">
                                  {MESSAGE_REACTIONS.map((emoji) => (
                                    <button
                                      key={emoji}
                                      type="button"
                                      aria-label={`React with ${emoji}`}
                                      disabled={messageActionId === message.id}
                                      onClick={() => {
                                        void handleReaction(message, emoji);
                                        setReactionPickerId(null);
                                      }}
                                    >
                                      {emoji}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                          <time dateTime={message.createdAt}>
                            {timeLabel(message.createdAt)}
                            {message.editedAt && <span className="chat-edited-label"> · edited</span>}
                          </time>
                        </>
                      )}
                    </article>
                  </div>
                );
              })}
              <div ref={messageEndRef} />
            </div>

            {error && <p className="chat-thread-error" role="alert">{error}</p>}
            {voiceRecorder.error && (
              <p className="chat-thread-error" role="alert">{voiceRecorder.error}</p>
            )}
            {audioVideoCall.error && (
              <p className="chat-thread-error" role="alert">{audioVideoCall.error}</p>
            )}
            {typingConversationId === selectedId && (
              <div className="chat-typing-indicator" role="status">
                <span className="typing-dots"><i /><i /><i /></span>
                {activeConversation.peer.displayName} is typing
              </div>
            )}
            {voiceRecorder.recording && (
              <p className="chat-recording-status" role="status">
                <span />
                Recording voice message · {durationLabel(voiceRecorder.durationSeconds)}
              </p>
            )}
            {selectedFile && (
              <div className="chat-selected-file">
                {selectedIsVoiceMessage ? <Mic size={15} /> : <Paperclip size={15} />}
                <span>{selectedIsVoiceMessage
                  ? `Voice message · ${durationLabel(voiceRecorder.durationSeconds)}`
                  : `${selectedFile.name} · ${fileSizeLabel(selectedFile.size)}`}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setSelectedIsVoiceMessage(false);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  aria-label={selectedIsVoiceMessage ? 'Remove voice message' : 'Remove attachment'}
                >
                  <X size={15} />
                </button>
              </div>
            )}
            <form className="chat-composer" onSubmit={handleSendMessage}>
              <input
                ref={fileInputRef}
                className="chat-file-input"
                type="file"
                onChange={handleFileSelection}
                aria-label="Choose a file to attach"
                disabled={sending || voiceRecorder.recording || voiceRecorder.starting}
              />
              <button
                className="chat-attach-button"
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach a file"
                disabled={sending || voiceRecorder.recording || voiceRecorder.starting}
              >
                <Paperclip size={17} />
              </button>
              <textarea
                value={messageText}
                onChange={(event) => handleMessageChange(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={voiceRecorder.recording
                  ? 'Recording voice message…'
                  : selectedFile ? 'Add a caption…' : 'Write a message…'}
                aria-label={selectedFile ? 'Add an attachment caption' : 'Write a message'}
                maxLength={4000}
                rows={1}
                disabled={voiceRecorder.recording || voiceRecorder.starting}
              />
              <span className="chat-composer-hint">Enter to send · Shift + Enter for a new line</span>
              <button
                className={`chat-voice-button${voiceRecorder.recording ? ' recording' : ''}`}
                type="button"
                onClick={() => {
                  if (voiceRecorder.recording) voiceRecorder.stop();
                  else void voiceRecorder.start();
                }}
                disabled={sending || voiceRecorder.starting
                  || (!voiceRecorder.recording && Boolean(selectedFile))}
                aria-label={voiceRecorder.recording ? 'Stop voice recording' : 'Record a voice message'}
                aria-pressed={voiceRecorder.recording}
                title={voiceRecorder.recording
                  ? `Stop recording · ${durationLabel(voiceRecorder.durationSeconds)}`
                  : 'Record a voice message'}
              >
                {voiceRecorder.recording ? <Square size={16} /> : <Mic size={17} />}
              </button>
              <button
                type="submit"
                disabled={sending || voiceRecorder.recording || voiceRecorder.starting
                  || (!selectedFile && !connected) || (!messageText.trim() && !selectedFile)}
                aria-label={selectedFile ? 'Send attachment' : 'Send message'}
              >
                {sending ? <LoaderCircle className="loading-icon" size={18} /> : <Send size={17} />}
              </button>
            </form>
          </>
        ) : (
          <div className="chat-welcome">
            <div className="chat-welcome-icon"><MessageCircle size={28} /></div>
            <h1>Your conversations, in one place.</h1>
            <p>Add a friend before starting a private conversation.</p>
            <span className={`chat-connection${connected ? ' online' : ''}`}>
              <span />
              {connected ? 'Secure session connected' : 'Connecting to chat…'}
            </span>
          </div>
        )}
      </section>
      {conversationInfoOpen && activeConversation && (
        <aside className="chat-info-panel" aria-label="Conversation details">
          <header className="chat-info-header">
            <div>
              <strong>Conversation details</strong>
              <span>Private conversation</span>
            </div>
            <button
              type="button"
              onClick={() => setConversationInfoOpen(false)}
              aria-label="Close conversation details"
            >
              <X size={17} />
            </button>
          </header>

          <div className="chat-info-content">
            <section className="chat-info-profile">
              <Avatar
                name={activeConversation.peer.displayName}
                presence={friendPresence[activeConversation.peer.id]}
                imageUrl={peerProfile?.id === activeConversation.peer.id ? peerProfile.avatarUrl : null}
              />
              <strong>{activeConversation.peer.displayName}</strong>
              <span>@{activeConversation.peer.username}</span>
              {peerProfile?.id === activeConversation.peer.id && peerProfile.bio && (
                <p className="chat-info-bio">{peerProfile.bio}</p>
              )}
              <span className={`chat-peer-presence${friendPresence[activeConversation.peer.id]?.online ? ' online' : ''}`}>
                <i />
                {presenceLabel(friendPresence[activeConversation.peer.id])}
              </span>
              {peerProfileError && <p className="chat-info-error" role="alert">{peerProfileError}</p>}
            </section>

            <section className="chat-info-section">
              <h2>Search recent messages</h2>
              <label className="chat-info-search">
                <Search size={15} />
                <input
                  type="search"
                  value={conversationSearch}
                  onChange={(event) => setConversationSearch(event.target.value)}
                  placeholder="Search text or files"
                  aria-label="Search recent messages"
                />
              </label>
              {conversationSearch.trim() && (
                <div className="chat-info-results" aria-live="polite">
                  {searchResults.length ? searchResults.map((message) => (
                    <button
                      key={message.id}
                      type="button"
                      onClick={() => jumpToMessage(message.id)}
                    >
                      <span>{message.body ?? message.attachment?.fileName ?? 'Attachment'}</span>
                      <time>{timeLabel(message.createdAt)}</time>
                    </button>
                  )) : (
                    <p>No matches in the 100 most recent messages.</p>
                  )}
                </div>
              )}
              <p className="chat-info-caption">Search covers the 100 most recent messages currently loaded.</p>
            </section>

            <section className="chat-info-section">
              <h2>Shared media &amp; files <span>{sharedAttachments.length}</span></h2>
              {sharedAttachments.length === 0 ? (
                <p className="chat-info-empty">Attachments shared in this chat will appear here.</p>
              ) : (
                <div className="chat-info-attachments">
                  {sharedAttachments.slice().reverse().map((message) => {
                    const attachment = message.attachment;
                    if (!attachment) return null;
                    const isImage = attachment.contentType.startsWith('image/');
                    return (
                      <div className="chat-info-attachment" key={attachment.id}>
                        <a
                          href={attachmentUrl(attachment.id)}
                          target={isImage ? '_blank' : undefined}
                          rel={isImage ? 'noreferrer' : undefined}
                          download={isImage ? undefined : attachment.fileName}
                        >
                          {isImage ? (
                            <img src={attachmentUrl(attachment.id)} alt="" loading="lazy" />
                          ) : (
                            <FileDown size={18} />
                          )}
                          <span>
                            <strong>{attachment.fileName}</strong>
                            <small>{fileSizeLabel(attachment.size)} · {timeLabel(message.createdAt)}</small>
                          </span>
                        </a>
                        <button
                          type="button"
                          onClick={() => jumpToMessage(message.id)}
                          aria-label={`Jump to message with ${attachment.fileName}`}
                          title="Jump to message"
                        >
                          <ArrowLeft size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="chat-info-section chat-info-danger-zone">
              <h2>Delete conversation</h2>
              <p>
                Permanently deletes the shared chat history and attachments for both people.
                Your friendship will remain.
              </p>
              <button
                type="button"
                onClick={() => void handleDeleteConversation()}
                disabled={conversationDeleting}
              >
                {conversationDeleting
                  ? <LoaderCircle className="loading-icon" size={15} />
                  : <Trash2 size={15} />}
                Delete for everyone
              </button>
            </section>
          </div>
        </aside>
      )}
      {profileEditorOpen && (
        <div className="profile-dialog-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !profileSaving) setProfileEditorOpen(false);
        }}>
          <section
            className="profile-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-dialog-title"
          >
            <header>
              <div>
                <h2 id="profile-dialog-title">Your profile</h2>
                <p>Update how friends see you.</p>
              </div>
              <button
                type="button"
                onClick={() => setProfileEditorOpen(false)}
                disabled={profileSaving}
                aria-label="Close profile editor"
              >
                <X size={18} />
              </button>
            </header>
            <form onSubmit={(event) => void handleProfileSave(event)}>
              <div className="profile-photo-control">
                <Avatar
                  name={user.displayName}
                  imageUrl={photoPreviewUrl ?? (removePhoto ? null : user.avatarUrl)}
                />
                <div>
                  <strong>Profile photo</strong>
                  <span>PNG, JPEG or WebP · up to 2 MB</span>
                  <div className="profile-photo-buttons">
                    <button
                      type="button"
                      onClick={() => profilePhotoInputRef.current?.click()}
                      disabled={profileSaving}
                    >
                      Choose photo
                    </button>
                    {(user.avatarUrl || profilePhoto) && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfilePhoto(null);
                          setRemovePhoto(true);
                          if (profilePhotoInputRef.current) profilePhotoInputRef.current.value = '';
                        }}
                        disabled={profileSaving}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <input
                    ref={profilePhotoInputRef}
                    className="profile-photo-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleProfilePhotoSelection}
                    aria-label="Choose a profile photo"
                  />
                </div>
              </div>
              {profilePhoto && <p className="profile-photo-name">{profilePhoto.name}</p>}
              {removePhoto && <p className="profile-photo-name">Photo will be removed when saved.</p>}

              <label>
                Display name
                <input
                  value={profileDraft.displayName}
                  onChange={(event) => setProfileDraft((current) => ({
                    ...current,
                    displayName: event.target.value
                  }))}
                  minLength={1}
                  maxLength={50}
                  required
                />
              </label>
              <label>
                Bio
                <textarea
                  value={profileDraft.bio}
                  onChange={(event) => setProfileDraft((current) => ({
                    ...current,
                    bio: event.target.value
                  }))}
                  maxLength={160}
                  rows={3}
                  placeholder="A little about you"
                />
                <span className="profile-bio-count">{profileDraft.bio.length}/160</span>
              </label>
              {profileError && <p className="profile-dialog-error" role="alert">{profileError}</p>}
              <footer>
                <button
                  type="button"
                  onClick={() => setProfileEditorOpen(false)}
                  disabled={profileSaving}
                >
                  Cancel
                </button>
                <button className="profile-save-button" type="submit" disabled={profileSaving}>
                  {profileSaving
                    ? <LoaderCircle className="loading-icon" size={15} />
                    : <Check size={15} />}
                  Save profile
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
      {deleteConfirmation && (
        <div
          className="chat-confirm-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !(
              conversationDeleting || (
                deleteConfirmation.kind === 'message'
                && messageActionId === deleteConfirmation.message.id
              )
            )) {
              setDeleteConfirmation(null);
            }
          }}
        >
          <section
            className="chat-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="chat-confirm-title"
            aria-describedby="chat-confirm-description"
          >
            <span className="chat-confirm-icon"><Trash2 size={19} /></span>
            <h2 id="chat-confirm-title">
              {deleteConfirmation.kind === 'conversation'
                ? 'Delete conversation?'
                : deleteConfirmation.message.attachment?.contentType.startsWith('image/')
                  ? 'Delete image?'
                  : 'Delete message?'}
            </h2>
            <p id="chat-confirm-description">
              {deleteConfirmation.kind === 'conversation'
                ? 'This permanently deletes the shared messages and attachments for both people. Your friendship will remain.'
                : deleteConfirmation.message.attachment?.contentType.startsWith('image/')
                  ? 'This deletes the image and its message for both people. This cannot be undone.'
                  : 'This deletes the message for both people. This cannot be undone.'}
            </p>
            <footer>
              <button
                type="button"
                onClick={() => setDeleteConfirmation(null)}
                disabled={conversationDeleting || (
                  deleteConfirmation.kind === 'message'
                  && messageActionId === deleteConfirmation.message.id
                )}
              >
                Cancel
              </button>
              <button
                className="chat-confirm-delete"
                type="button"
                onClick={() => void confirmDelete()}
                disabled={conversationDeleting || (
                  deleteConfirmation.kind === 'message'
                  && messageActionId === deleteConfirmation.message.id
                )}
              >
                {conversationDeleting || (
                  deleteConfirmation.kind === 'message'
                  && messageActionId === deleteConfirmation.message.id
                )
                  ? <LoaderCircle className="loading-icon" size={15} />
                  : <Trash2 size={15} />}
                Delete for everyone
              </button>
            </footer>
          </section>
        </div>
      )}
      <CallOverlay
        call={audioVideoCall.call}
        localStream={audioVideoCall.localStream}
        remoteStream={audioVideoCall.remoteStream}
        muted={audioVideoCall.muted}
        videoEnabled={audioVideoCall.videoEnabled}
        error={audioVideoCall.error}
        onAccept={() => void audioVideoCall.acceptCall()}
        onEnd={audioVideoCall.endCall}
        onToggleMute={audioVideoCall.toggleMute}
        onToggleVideo={audioVideoCall.toggleVideo}
      />
    </main>
  );
}
