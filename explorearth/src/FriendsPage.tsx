import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check, LoaderCircle, MessageCircle, MoreHorizontal, Search, UserPlus,
  UserRound, UserX, UsersRound, X
} from 'lucide-react';
import type { AuthUser } from './authApi';
import PrivateNavigation, { PeopleConfirmDialog } from './PrivateNavigation';
import {
  acceptFriendRequest,
  blockUser,
  connectChatSocket,
  deleteFriendRequest,
  fetchBlockedUsers,
  fetchFriends,
  removeFriend,
  searchPeople,
  sendFriendRequest,
  startConversation,
  unblockUser,
  type ChatPeer,
  type FriendPresence,
  type FriendRequest,
  type FriendSearchResult,
  type FriendState
} from './chatApi';
import { AuthApiError } from './authApi';
import './PeoplePages.css';

type Props = {
  user: AuthUser;
  csrfToken: string;
  authBusy: boolean;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
};

type FriendTab = 'all' | 'online' | 'requests' | 'sent' | 'blocked';

const EMPTY_FRIENDS: FriendState = { friends: [], incomingRequests: [], outgoingRequests: [] };
const tabs: { id: FriendTab; label: string }[] = [
  { id: 'all', label: 'All Friends' },
  { id: 'online', label: 'Online' },
  { id: 'requests', label: 'Friend Requests' },
  { id: 'sent', label: 'Sent Requests' },
  { id: 'blocked', label: 'Blocked Users' }
];

function errorText(error: unknown): string {
  return error instanceof AuthApiError ? error.message : 'The request could not be completed.';
}

function formatLastSeen(value: string | null | undefined): string {
  if (!value) return 'Offline';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Offline';
  return `Last seen ${date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })}`;
}

function PersonAvatar({
  person,
  presence
}: {
  person: ChatPeer;
  presence?: FriendPresence;
}) {
  return (
    <span className={`people-avatar people-card-avatar${presence?.online ? ' online' : ''}`}>
      <UserRound size={23} />
      {person.avatarUrl && <img src={person.avatarUrl} alt="" onError={(event) => event.currentTarget.remove()} />}
      {presence && <i aria-label={presence.online ? 'Online' : 'Offline'} />}
    </span>
  );
}

export default function FriendsPage({
  user,
  csrfToken,
  authBusy,
  onNavigate,
  onSignOut
}: Props) {
  const [friendState, setFriendState] = useState<FriendState>(EMPTY_FRIENDS);
  const [blockedUsers, setBlockedUsers] = useState<ChatPeer[]>([]);
  const [presence, setPresence] = useState<Record<string, FriendPresence>>({});
  const [tab, setTab] = useState<FriendTab>(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    return tabs.some((item) => item.id === requestedTab)
      ? requestedTab as FriendTab
      : 'all';
  });
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<FriendSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{ kind: 'remove' | 'block'; person: ChatPeer } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [friends, blocked] = await Promise.all([fetchFriends(), fetchBlockedUsers()]);
      setFriendState(friends);
      setBlockedUsers(blocked);
      setError('');
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(refresh);
    const socket = connectChatSocket();
    socket.on('connect', () => socket.emit('presence:sync'));
    socket.on('presence:snapshot', (snapshot) => {
      setPresence(Object.fromEntries(snapshot.map((item) => [item.userId, item])));
    });
    socket.on('presence:update', (update) => {
      setPresence((current) => ({ ...current, [update.userId]: update }));
    });
    socket.on('friends:updated', () => void refresh());
    return () => { socket.disconnect(); };
  }, [refresh]);

  useEffect(() => {
    const query = search.trim();
    if (query.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    let active = true;
    setResults([]);
    setSearching(true);
    setError('');
    const timeout = setTimeout(() => {
      void searchPeople(query)
        .then((people) => {
          if (active) setResults(people);
        })
        .catch((requestError: unknown) => {
          if (active) setError(errorText(requestError));
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 300);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [search]);

  const visibleFriends = useMemo(() => {
    return friendState.friends
      .filter((friend) => tab !== 'online' || presence[friend.id]?.online)
      .sort((first, second) => Number(Boolean(presence[second.id]?.online)) - Number(Boolean(presence[first.id]?.online)));
  }, [friendState.friends, presence, tab]);

  async function runAction(id: string, action: () => Promise<void>, successMessage: string): Promise<boolean> {
    setBusyId(id);
    setError('');
    setNotice('');
    setMenuId(null);
    try {
      await action();
      await refresh();
      setNotice(successMessage);
      return true;
    } catch (requestError) {
      setError(errorText(requestError));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function messageFriend(friend: ChatPeer) {
    setBusyId(`message:${friend.id}`);
    setError('');
    try {
      const conversation = await startConversation(csrfToken, friend.username);
      onNavigate(`/?conversation=${encodeURIComponent(conversation.id)}`);
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setBusyId(null);
    }
  }

  async function handleAccept(request: FriendRequest) {
    await runAction(
      request.id,
      async () => { await acceptFriendRequest(csrfToken, request.id); },
      `${request.user.displayName} is now your friend.`
    );
  }

  async function handleCancel(request: FriendRequest) {
    await runAction(
      request.id,
      async () => { await deleteFriendRequest(csrfToken, request.id); },
      'Friend request cancelled.'
    );
  }

  async function handleAdd(result: FriendSearchResult) {
    const sent = await runAction(
      result.user.id,
      async () => { await sendFriendRequest(csrfToken, result.user.username); },
      `Friend request sent to ${result.user.displayName}.`
    );
    if (sent) {
      setResults((current) => current.map((item) => item.user.id === result.user.id
        ? { ...item, relationship: 'outgoing' }
        : item));
    }
  }

  async function acceptSearchRequest(result: FriendSearchResult) {
    const requestId = result.requestId;
    if (!requestId) return;
    const accepted = await runAction(
      result.user.id,
      async () => { await acceptFriendRequest(csrfToken, requestId); },
      `${result.user.displayName} is now your friend.`
    );
    if (accepted) {
      setResults((current) => current.map((item) => item.user.id === result.user.id
        ? { ...item, relationship: 'friends', requestId: null }
        : item));
    }
  }

  async function confirmFriendAction() {
    if (!pendingAction) return;
    const action = pendingAction;
    await runAction(
      action.person.id,
      () => action.kind === 'remove'
        ? removeFriend(csrfToken, action.person.id)
        : blockUser(csrfToken, action.person.id),
      action.kind === 'remove' ? 'Friend removed.' : 'User blocked.'
    );
    setPendingAction(null);
  }

  const requestCount = friendState.incomingRequests.length;
  const currentCount = tab === 'online'
    ? visibleFriends.length
    : tab === 'requests'
      ? requestCount
      : tab === 'sent'
        ? friendState.outgoingRequests.length
        : tab === 'blocked'
          ? blockedUsers.length
          : friendState.friends.length;

  return (
    <div className="people-layout">
      <PrivateNavigation
        user={user}
        active="friends"
        authBusy={authBusy}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
      />
      <main className="people-main">
        <header className="people-page-header">
          <div>
            <span className="people-eyebrow"><UsersRound size={14} /> YOUR CIRCLE</span>
            <h1>Friends</h1>
            <p>Stay close to the people you care about.</p>
          </div>
          <div className="people-header-actions">
            <label className="people-search">
              <Search size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by username or name"
                aria-label="Search people by username or name"
              />
            </label>
          </div>
        </header>

        <nav className="people-tabs" aria-label="Friend lists">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              className={tab === item.id ? 'active' : ''}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              <span>{item.id === 'all' ? friendState.friends.length
                : item.id === 'online' ? friendState.friends.filter((friend) => presence[friend.id]?.online).length
                  : item.id === 'requests' ? friendState.incomingRequests.length
                    : item.id === 'sent' ? friendState.outgoingRequests.length : blockedUsers.length}</span>
            </button>
          ))}
        </nav>

        {error && <p className="people-alert" role="alert">{error}</p>}
        {notice && <p className="people-notice" role="status">{notice}</p>}
        <div className="people-section-heading">
          <div>
            <h2>{search.trim().length >= 2 ? 'Search results' : tabs.find((item) => item.id === tab)?.label}</h2>
            <span>{search.trim().length >= 2 ? results.length : currentCount} people</span>
          </div>
        </div>

        {search.trim().length >= 2 ? (
          searching ? (
            <div className="people-loading"><LoaderCircle className="loading-icon" size={22} /> Searching accounts…</div>
          ) : results.length === 0 ? (
            <div className="people-empty">
              <Search size={27} />
              <strong>No matching accounts found.</strong>
              <span>Try a username or display name.</span>
            </div>
          ) : (
            <div className="people-search-results" aria-live="polite">
              {results.map((result) => (
                <article className="people-search-result" key={result.user.id}>
                  <PersonAvatar person={result.user} />
                  <button
                    className="people-search-result-copy"
                    type="button"
                    onClick={() => onNavigate(`/users/${encodeURIComponent(result.user.username)}`)}
                  >
                    <strong>{result.user.displayName}</strong>
                    <span>@{result.user.username}</span>
                  </button>
                  {result.relationship === 'friends' ? (
                    <button
                      className="people-search-action"
                      type="button"
                      onClick={() => void messageFriend(result.user)}
                      disabled={busyId === `message:${result.user.id}`}
                      aria-label={`Open chat with ${result.user.displayName}`}
                      title="Message"
                    >
                      {busyId === `message:${result.user.id}`
                        ? <LoaderCircle className="loading-icon" size={19} />
                        : <MessageCircle size={19} />}
                    </button>
                  ) : result.relationship === 'none' ? (
                    <button
                      className="people-search-action"
                      type="button"
                      onClick={() => void handleAdd(result)}
                      disabled={busyId === result.user.id}
                      aria-label={`Add ${result.user.displayName} as a friend`}
                      title="Add friend"
                    >
                      {busyId === result.user.id
                        ? <LoaderCircle className="loading-icon" size={19} />
                        : <UserPlus size={19} />}
                    </button>
                  ) : result.relationship === 'incoming' && result.requestId ? (
                    <button
                      className="people-search-action"
                      type="button"
                      onClick={() => void acceptSearchRequest(result)}
                      disabled={busyId === result.user.id}
                      aria-label={`Accept friend request from ${result.user.displayName}`}
                      title="Accept request"
                    >
                      {busyId === result.user.id
                        ? <LoaderCircle className="loading-icon" size={19} />
                        : <Check size={19} />}
                    </button>
                  ) : (
                    <span className="people-search-relation">
                      {result.relationship === 'incoming' ? 'Request received' : 'Requested'}
                    </span>
                  )}
                </article>
              ))}
            </div>
          )
        ) : loading ? (
          <div className="people-loading"><LoaderCircle className="loading-icon" size={22} /> Loading friends…</div>
        ) : tab === 'all' || tab === 'online' ? (
          visibleFriends.length === 0 ? (
            <div className="people-empty">
              <UsersRound size={27} />
              <strong>{tab === 'online' ? 'No friends are online right now.' : 'Your friends will appear here.'}</strong>
              <span>{tab === 'online' ? 'We’ll show them as they come online.' : 'Use Add Friend to find people you know.'}</span>
            </div>
          ) : (
            <div className="people-card-grid">
              {visibleFriends.map((friend) => {
                const peerPresence = presence[friend.id];
                return (
                  <article className="friend-card" key={friend.id}>
                    <div className="friend-card-menu-wrap">
                      <button
                        className="friend-card-more"
                        type="button"
                        aria-label={`More actions for ${friend.displayName}`}
                        aria-expanded={menuId === friend.id}
                        onClick={() => setMenuId((current) => current === friend.id ? null : friend.id)}
                      >
                        <MoreHorizontal size={19} />
                      </button>
                      {menuId === friend.id && (
                        <div className="friend-action-menu">
                          <button
                            type="button"
                            onClick={() => setPendingAction({ kind: 'remove', person: friend })}
                          >
                            <UserX size={14} /> Remove friend
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingAction({ kind: 'block', person: friend })}
                          >
                            <X size={14} /> Block user
                          </button>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="friend-card-profile"
                      onClick={() => onNavigate(`/users/${encodeURIComponent(friend.username)}`)}
                    >
                      <PersonAvatar person={friend} presence={peerPresence} />
                      <strong>{friend.displayName}</strong>
                      <small>@{friend.username}</small>
                    </button>
                    <span className={`friend-presence${peerPresence?.online ? ' online' : ''}`}>
                      <i /> {peerPresence?.online ? 'Online' : formatLastSeen(peerPresence?.lastSeenAt)}
                    </span>
                    <div className="friend-card-actions">
                      <button
                        className="people-primary-button"
                        type="button"
                        onClick={() => void messageFriend(friend)}
                        disabled={busyId === `message:${friend.id}`}
                      >
                        {busyId === `message:${friend.id}`
                          ? <LoaderCircle className="loading-icon" size={15} />
                          : <MessageCircle size={15} />}
                        Message
                      </button>
                      <button
                        className="people-secondary-button"
                        type="button"
                        onClick={() => onNavigate(`/users/${encodeURIComponent(friend.username)}`)}
                      >
                        View Profile
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : tab === 'requests' ? (
          friendState.incomingRequests.length === 0 ? (
            <div className="people-empty"><Check size={26} /><strong>No pending requests.</strong></div>
          ) : (
            <div className="people-list">
              {friendState.incomingRequests.map((request) => (
                <article className="people-row-card" key={request.id}>
                  <PersonAvatar person={request.user} />
                  <button type="button" className="people-person-copy" onClick={() => onNavigate(`/users/${encodeURIComponent(request.user.username)}`)}>
                    <strong>{request.user.displayName}</strong><small>@{request.user.username}</small>
                  </button>
                  <button className="people-primary-button" type="button" onClick={() => void handleAccept(request)} disabled={busyId === request.id}>
                    {busyId === request.id ? <LoaderCircle className="loading-icon" size={15} /> : <Check size={15} />} Accept
                  </button>
                  <button className="people-secondary-button" type="button" onClick={() => void handleCancel(request)} disabled={busyId === request.id}>
                    <X size={15} /> Reject
                  </button>
                </article>
              ))}
            </div>
          )
        ) : tab === 'sent' ? (
          friendState.outgoingRequests.length === 0 ? (
            <div className="people-empty"><UserPlus size={26} /><strong>No sent requests.</strong></div>
          ) : (
            <div className="people-list">
              {friendState.outgoingRequests.map((request) => (
                <article className="people-row-card" key={request.id}>
                  <PersonAvatar person={request.user} />
                  <button type="button" className="people-person-copy" onClick={() => onNavigate(`/users/${encodeURIComponent(request.user.username)}`)}>
                    <strong>{request.user.displayName}</strong><small>@{request.user.username}</small>
                  </button>
                  <span className="people-relationship">Request pending</span>
                  <button className="people-secondary-button" type="button" onClick={() => void handleCancel(request)} disabled={busyId === request.id}>
                    <X size={15} /> Cancel request
                  </button>
                </article>
              ))}
            </div>
          )
        ) : blockedUsers.length === 0 ? (
          <div className="people-empty"><UserX size={26} /><strong>You have no blocked users.</strong></div>
        ) : (
          <div className="people-list">
            {blockedUsers.map((blocked) => (
              <article className="people-row-card" key={blocked.id}>
                <PersonAvatar person={blocked} />
                <span className="people-person-copy"><strong>{blocked.displayName}</strong><small>@{blocked.username}</small></span>
                <span className="people-relationship">Blocked</span>
                <button className="people-secondary-button" type="button" onClick={() => void runAction(blocked.id, () => unblockUser(csrfToken, blocked.id), 'User unblocked.')} disabled={busyId === blocked.id}>
                  {busyId === blocked.id ? <LoaderCircle className="loading-icon" size={15} /> : <Check size={15} />} Unblock
                </button>
              </article>
            ))}
          </div>
        )}
      </main>
      {pendingAction && (
        <PeopleConfirmDialog
          title={pendingAction.kind === 'remove' ? 'Remove friend?' : 'Block user?'}
          description={pendingAction.kind === 'remove'
            ? `Remove ${pendingAction.person.displayName} from your friends?`
            : `${pendingAction.person.displayName} will be removed from your friends and will not be able to contact you.`}
          confirmLabel={pendingAction.kind === 'remove' ? 'Remove friend' : 'Block user'}
          busy={busyId === pendingAction.person.id}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void confirmFriendAction()}
        />
      )}
    </div>
  );
}
