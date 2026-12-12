import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft, Check, ImagePlus, LoaderCircle, LockKeyhole, MessageCircle,
  Save, Shield, UserRound, X
} from 'lucide-react';
import {
  AuthApiError,
  changeAccountPassword,
  deleteAccount,
  fetchAccountSessions,
  MAX_PROFILE_COVER_SIZE,
  MAX_PROFILE_IMAGE_SIZE,
  fetchMyProfile,
  fetchProfileSettings,
  fetchPublicProfile,
  removeProfileCover,
  removeProfilePhoto,
  revokeAccountSession,
  updateProfileSettings,
  updateUserProfile,
  uploadProfileCover,
  uploadProfilePhoto,
  type AuthUser,
  type AccountSession,
  type ProfileRecord,
  type ProfileSettings
} from './authApi';
import PrivateNavigation, { PeopleConfirmDialog } from './PrivateNavigation';
import {
  acceptFriendRequest,
  blockUser,
  connectChatSocket,
  deleteFriendRequest,
  fetchFriends,
  removeFriend,
  searchPeople,
  sendFriendRequest,
  startConversation,
  type ChatSocket,
  type FriendRelationship,
  type FriendState
} from './chatApi';
import './PeoplePages.css';

type Props = {
  user: AuthUser;
  csrfToken: string;
  authBusy: boolean;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
  onProfileUpdated: (user: AuthUser) => void;
  settingsPage?: boolean;
};

const DEFAULT_SETTINGS: ProfileSettings = {
  visibility: 'FRIENDS',
  showOnline: true,
  showLastSeen: true,
  readReceipts: true,
  notifications: true
};

function message(error: unknown): string {
  return error instanceof AuthApiError ? error.message : 'The request could not be completed.';
}

function ProfileHero({ profile }: { profile: ProfileRecord }) {
  return (
    <div className="profile-hero">
      {profile.coverUrl
        ? <img className="profile-cover-image" src={profile.coverUrl} alt="" />
        : <div className="profile-cover-placeholder"><span>EXPLOREARTH</span></div>}
      <div className="profile-hero-identity">
        <span className="profile-large-avatar">
          <UserRound size={34} />
          {profile.avatarUrl && <img src={profile.avatarUrl} alt="" onError={(event) => event.currentTarget.remove()} />}
        </span>
        <div>
          <h2>{profile.displayName}</h2>
          <span>@{profile.username}</span>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="profile-setting-row">
      <span><strong>{title}</strong><small>{description}</small></span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

export default function ProfilePage({
  user,
  csrfToken,
  authBusy,
  onNavigate,
  onSignOut,
  onProfileUpdated,
  settingsPage = false
}: Props) {
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [settings, setSettings] = useState<ProfileSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState({ username: user.username, displayName: user.displayName, bio: user.bio });
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [removeCover, setRemoveCover] = useState(false);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [online, setOnline] = useState(false);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(settingsPage);
  const [passwordDraft, setPasswordDraft] = useState({ currentPassword: '', newPassword: '' });
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [accountDeletePassword, setAccountDeletePassword] = useState('');
  const [accountDeletePhrase, setAccountDeletePhrase] = useState('');
  const [accountDeleting, setAccountDeleting] = useState(false);
  const privateSocket = useRef<ChatSocket | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([fetchMyProfile(), fetchProfileSettings()])
      .then(([nextProfile, nextSettings]) => {
        if (!active) return;
        setProfile(nextProfile);
        setDraft({
          username: nextProfile.username,
          displayName: nextProfile.displayName,
          bio: nextProfile.bio
        });
        setSettings(nextSettings);
      })
      .catch((requestError: unknown) => {
        if (active) setError(message(requestError));
      })
      .finally(() => { if (active) setLoading(false); });
    const socket = connectChatSocket();
    privateSocket.current = socket;
    socket.on('connect', () => {
      setOnline(true);
      socket.emit('presence:sync');
    });
    socket.on('disconnect', () => setOnline(false));
    return () => {
      active = false;
      privateSocket.current = null;
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!settingsPage) return;
    let active = true;
    void fetchAccountSessions()
      .then((result) => { if (active) setSessions(result); })
      .catch((requestError: unknown) => { if (active) setError(message(requestError)); })
      .finally(() => { if (active) setSessionsLoading(false); });
    return () => { active = false; };
  }, [settingsPage]);

  const avatarPreview = useMemo(
    () => avatarFile ? URL.createObjectURL(avatarFile) : null,
    [avatarFile]
  );
  const coverPreview = useMemo(
    () => coverFile ? URL.createObjectURL(coverFile) : null,
    [coverFile]
  );
  useEffect(() => () => {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    if (coverPreview) URL.revokeObjectURL(coverPreview);
  }, [avatarPreview, coverPreview]);

  function chooseImage(event: ChangeEvent<HTMLInputElement>, kind: 'avatar' | 'cover') {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!file) return;
    const maximum = kind === 'avatar' ? MAX_PROFILE_IMAGE_SIZE : MAX_PROFILE_COVER_SIZE;
    if (file.size > maximum) {
      setError(kind === 'avatar' ? 'Profile photos must be 2 MB or smaller.' : 'Cover images must be 10 MB or smaller.');
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPEG, or WebP image.');
      return;
    }
    setError('');
    if (kind === 'avatar') {
      setAvatarFile(file);
      setRemoveAvatar(false);
    } else {
      setCoverFile(file);
      setRemoveCover(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      let updated = await updateUserProfile(csrfToken, draft);
      if (avatarFile) updated = await uploadProfilePhoto(csrfToken, avatarFile);
      else if (removeAvatar) updated = await removeProfilePhoto(csrfToken);
      onProfileUpdated(updated);
      if (coverFile) await uploadProfileCover(csrfToken, coverFile);
      else if (removeCover) await removeProfileCover(csrfToken);
      const refreshed = await fetchMyProfile();
      setProfile(refreshed);
      setDraft({
        username: refreshed.username,
        displayName: refreshed.displayName,
        bio: refreshed.bio
      });
      setAvatarFile(null);
      setCoverFile(null);
      setRemoveAvatar(false);
      setRemoveCover(false);
      setEditing(false);
      setNotice('Profile changes saved.');
    } catch (requestError) {
      setError(message(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings() {
    setSettingsSaving(true);
    setError('');
    setNotice('');
    try {
      setSettings(await updateProfileSettings(csrfToken, settings));
      privateSocket.current?.emit('presence:sync');
      setNotice('Privacy and notification settings saved.');
    } catch (requestError) {
      setError(message(requestError));
    } finally {
      setSettingsSaving(false);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordSaving(true);
    setError('');
    setNotice('');
    try {
      await changeAccountPassword(csrfToken, passwordDraft);
      setPasswordDraft({ currentPassword: '', newPassword: '' });
      setSessions(await fetchAccountSessions());
      setNotice('Password changed. Other active sessions were signed out.');
    } catch (requestError) {
      setError(message(requestError));
    } finally {
      setPasswordSaving(false);
    }
  }

  async function endSession(session: AccountSession) {
    if (session.current) return;
    setError('');
    try {
      await revokeAccountSession(csrfToken, session.id);
      setSessions((current) => current.filter((item) => item.id !== session.id));
      setNotice('Session ended.');
    } catch (requestError) {
      setError(message(requestError));
    }
  }

  async function removeAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (accountDeletePhrase !== 'DELETE') {
      setError('Type DELETE to confirm account removal.');
      return;
    }
    setAccountDeleting(true);
    setError('');
    try {
      await deleteAccount(csrfToken, accountDeletePassword);
      await onSignOut();
      onNavigate('/');
    } catch (requestError) {
      setError(message(requestError));
    } finally {
      setAccountDeleting(false);
    }
  }

  return (
    <div className="people-layout">
      <PrivateNavigation
        user={user}
        active={settingsPage ? 'settings' : 'profile'}
        authBusy={authBusy}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
      />
      <main className="people-main profile-main">
        <header className="people-page-header">
          <div>
            <span className="people-eyebrow"><UserRound size={14} /> YOUR ACCOUNT</span>
            <h1>{settingsPage ? 'Settings' : 'My Profile'}</h1>
            <p>{settingsPage ? 'Control your privacy and account preferences.' : 'Manage your public details and profile appearance.'}</p>
          </div>
          {!settingsPage && !editing && (
            <button className="people-primary-button" type="button" onClick={() => setEditing(true)}>
              <UserRound size={15} /> Edit Profile
            </button>
          )}
        </header>
        {error && <p className="people-alert" role="alert">{error}</p>}
        {notice && <p className="people-notice" role="status">{notice}</p>}
        {loading ? (
          <div className="people-loading"><LoaderCircle className="loading-icon" size={22} /> Loading profile…</div>
        ) : profile ? (
          <>
            <ProfileHero profile={{
              ...profile,
              avatarUrl: avatarPreview ?? (removeAvatar ? null : profile.avatarUrl),
              coverUrl: coverPreview ?? (removeCover ? null : profile.coverUrl)
            }} />
            {settingsPage ? (
              <div className="profile-settings-stack">
                <section className="people-panel">
                  <div className="people-panel-heading"><Shield size={18} /><div><h2>Privacy and preferences</h2><p>Choose what other people can see.</p></div></div>
                  <label className="profile-visibility-control">
                    <span><strong>Profile visibility</strong><small>Who can view your profile details and images?</small></span>
                    <select
                      value={settings.visibility}
                      onChange={(event) => setSettings((current) => ({
                        ...current,
                        visibility: event.target.value === 'PUBLIC' ? 'PUBLIC' : 'FRIENDS'
                      }))}
                    >
                      <option value="FRIENDS">Friends only</option>
                      <option value="PUBLIC">Public</option>
                    </select>
                  </label>
                  <ToggleRow title="Online visibility" description="Let friends see when you are online." checked={settings.showOnline} onChange={(checked) => setSettings((current) => ({ ...current, showOnline: checked }))} />
                  <ToggleRow title="Last seen" description="Show friends when you were last active." checked={settings.showLastSeen} onChange={(checked) => setSettings((current) => ({ ...current, showLastSeen: checked }))} />
                  <ToggleRow title="Read receipts" description="Allow read status when that feature is available." checked={settings.readReceipts} onChange={(checked) => setSettings((current) => ({ ...current, readReceipts: checked }))} />
                  <ToggleRow title="Notifications" description="Allow in-app message and friend-request alerts." checked={settings.notifications} onChange={(checked) => setSettings((current) => ({ ...current, notifications: checked }))} />
                  <div className="people-panel-actions">
                    <button className="people-primary-button" type="button" onClick={() => void saveSettings()} disabled={settingsSaving}>
                      {settingsSaving ? <LoaderCircle className="loading-icon" size={15} /> : <Save size={15} />} Save settings
                    </button>
                    <button className="people-secondary-button" type="button" onClick={() => onNavigate('/friends?tab=blocked')}>
                      Manage blocked users
                    </button>
                  </div>
                </section>
                <section className="people-panel">
                  <div className="people-panel-heading"><LockKeyhole size={18} /><div><h2>Change password</h2><p>Use at least 12 characters. Other sessions are signed out after a change.</p></div></div>
                  <form className="profile-security-form" onSubmit={(event) => void savePassword(event)}>
                    <label>Current password<input type="password" autoComplete="current-password" value={passwordDraft.currentPassword} onChange={(event) => setPasswordDraft((current) => ({ ...current, currentPassword: event.target.value }))} required /></label>
                    <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} value={passwordDraft.newPassword} onChange={(event) => setPasswordDraft((current) => ({ ...current, newPassword: event.target.value }))} required /></label>
                    <button className="people-primary-button" type="submit" disabled={passwordSaving}>
                      {passwordSaving ? <LoaderCircle className="loading-icon" size={15} /> : <Check size={15} />} Update password
                    </button>
                  </form>
                </section>
                <section className="people-panel">
                  <div className="people-panel-heading"><Shield size={18} /><div><h2>Active sessions</h2><p>Manage devices where your account is signed in.</p></div></div>
                  {sessionsLoading ? <div className="people-loading"><LoaderCircle className="loading-icon" size={17} /> Loading sessions…</div>
                    : sessions.map((session) => (
                      <div className="profile-session-row" key={session.id}>
                        <span><strong>{session.current ? 'This device' : 'Active session'}</strong><small>Signed in {new Date(session.createdAt).toLocaleString()}</small></span>
                        {session.current
                          ? <small className="people-relationship">Current</small>
                          : <button className="people-secondary-button" type="button" onClick={() => void endSession(session)}>Sign out</button>}
                      </div>
                    ))}
                </section>
                <section className="people-panel profile-delete-panel">
                  <div className="people-panel-heading"><X size={18} /><div><h2>Delete account</h2><p>Deletes your profile, conversations, requests, and account data.</p></div></div>
                  <form className="profile-security-form" onSubmit={(event) => void removeAccount(event)}>
                    <label>Confirm with your password<input type="password" autoComplete="current-password" value={accountDeletePassword} onChange={(event) => setAccountDeletePassword(event.target.value)} required /></label>
                    <label>Type DELETE to continue<input value={accountDeletePhrase} onChange={(event) => setAccountDeletePhrase(event.target.value)} required /></label>
                    <button className="people-danger-button" type="submit" disabled={accountDeleting || accountDeletePhrase !== 'DELETE'}>
                      {accountDeleting ? <LoaderCircle className="loading-icon" size={15} /> : <X size={15} />} Delete account permanently
                    </button>
                  </form>
                </section>
              </div>
            ) : (
              <div className="profile-page-grid">
                {editing ? (
                <section className="people-panel">
                  <div className="people-panel-heading"><UserRound size={18} /><div><h2>Edit profile</h2><p>Your profile is visible according to your privacy settings.</p></div></div>
                  <form className="profile-edit-form" onSubmit={(event) => void saveProfile(event)}>
                    <div className="profile-cover-editor">
                      <div className="profile-cover-preview">
                        {coverPreview ?? (!removeCover ? profile.coverUrl : null)
                          ? <img src={coverPreview ?? (!removeCover ? profile.coverUrl ?? undefined : undefined)} alt="" onError={(event) => event.currentTarget.remove()} />
                          : <span><ImagePlus size={19} /> Add a cover image</span>}
                      </div>
                      <label className="people-secondary-button">
                        <ImagePlus size={14} /> Upload cover
                        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => chooseImage(event, 'cover')} />
                      </label>
                      {(profile.coverUrl || coverFile) && (
                        <button className="profile-remove-image" type="button" onClick={() => { setCoverFile(null); setRemoveCover(true); }}>
                          <X size={14} /> Remove
                        </button>
                      )}
                    </div>
                    <div className="profile-avatar-editor">
                      <span className="profile-large-avatar">
                        <UserRound size={30} />
                        {(avatarPreview ?? (!removeAvatar ? profile.avatarUrl : null))
                          && <img src={avatarPreview ?? (!removeAvatar ? profile.avatarUrl ?? undefined : undefined)} alt="" onError={(event) => event.currentTarget.remove()} />}
                      </span>
                      <div><strong>Profile picture</strong><small>PNG, JPEG or WebP · up to 2 MB</small></div>
                      <label className="people-secondary-button">
                        Upload
                        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => chooseImage(event, 'avatar')} />
                      </label>
                      {(profile.avatarUrl || avatarFile) && (
                        <button className="profile-remove-image" type="button" onClick={() => { setAvatarFile(null); setRemoveAvatar(true); }}>
                          Remove
                        </button>
                      )}
                    </div>
                    <label>Username
                      <input
                        value={draft.username}
                        onChange={(event) => setDraft((current) => ({ ...current, username: event.target.value.toLowerCase() }))}
                        autoComplete="username"
                        minLength={3}
                        maxLength={24}
                        pattern="[a-zA-Z0-9_]+"
                        required
                      />
                      <small>Letters, numbers, and underscores. Availability is checked when saved.</small>
                    </label>
                    <label>Display name
                      <input value={draft.displayName} onChange={(event) => setDraft((current) => ({ ...current, displayName: event.target.value }))} maxLength={50} required />
                    </label>
                    <label>Bio
                      <textarea value={draft.bio} onChange={(event) => setDraft((current) => ({ ...current, bio: event.target.value }))} maxLength={160} rows={4} />
                      <small>{draft.bio.length}/160</small>
                    </label>
                    <div className="people-panel-actions">
                      <button className="people-primary-button" type="submit" disabled={saving}>
                        {saving ? <LoaderCircle className="loading-icon" size={15} /> : <Check size={15} />} Save Changes
                      </button>
                      <button className="people-secondary-button" type="button" disabled={saving} onClick={() => {
                        setDraft({ username: profile.username, displayName: profile.displayName, bio: profile.bio });
                        setAvatarFile(null);
                        setCoverFile(null);
                        setRemoveAvatar(false);
                        setRemoveCover(false);
                        setEditing(false);
                      }}>
                        <X size={15} /> Cancel
                      </button>
                    </div>
                  </form>
                </section>
                ) : (
                  <section className="people-panel profile-about-panel">
                    <div className="people-panel-heading"><UserRound size={18} /><div><h2>About {profile.displayName}</h2><p>Your profile summary.</p></div></div>
                    <p>{profile.bio || 'Add a short bio to tell people a little about yourself.'}</p>
                    <button className="people-secondary-button" type="button" onClick={() => setEditing(true)}>
                      <UserRound size={15} /> Edit Profile
                    </button>
                  </section>
                )}
                <section className="people-panel account-info-panel">
                  <div className="people-panel-heading"><LockKeyhole size={18} /><div><h2>Account information</h2><p>Private account details.</p></div></div>
                  <dl>
                    <div><dt>Username</dt><dd>@{profile.username}</dd></div>
                    <div><dt>Display name</dt><dd>{profile.displayName}</dd></div>
                    <div><dt>Joined</dt><dd>{new Date(profile.createdAt).toLocaleDateString()}</dd></div>
                    <div><dt>Account status</dt><dd><span className={`profile-status${online ? ' online' : ''}`}><i />{online ? 'Online' : 'Offline'}</span></dd></div>
                  </dl>
                  <button className="people-secondary-button" type="button" onClick={() => onNavigate('/settings')}>
                    <Shield size={15} /> Privacy &amp; Settings
                  </button>
                </section>
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}

export function OtherUserProfilePage({
  user,
  csrfToken,
  authBusy,
  username,
  onNavigate,
  onSignOut
}: Omit<Props, 'onProfileUpdated' | 'settingsPage'> & { username: string }) {
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [relationship, setRelationship] = useState<FriendRelationship>('none');
  const [requestId, setRequestId] = useState<string | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingAction, setPendingAction] = useState<'remove' | 'block' | null>(null);
  const peerIdRef = useRef<string | null>(null);
  const peerSocketRef = useRef<ChatSocket | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchPublicProfile(username),
      fetchFriends(),
      searchPeople(username)
    ]).then(([nextProfile, friends, results]) => {
      if (!active) return;
      setProfile(nextProfile);
      peerIdRef.current = nextProfile.id;
      peerSocketRef.current?.emit('presence:sync');
      const peerResult = results.find((result) => result.user.username === nextProfile.username);
      if (peerResult) {
        setRelationship(peerResult.relationship);
        setRequestId(peerResult.requestId);
      } else {
        const incoming = friends.incomingRequests.find((item) => item.user.username === nextProfile.username);
        const outgoing = friends.outgoingRequests.find((item) => item.user.username === nextProfile.username);
        if (incoming) {
          setRelationship('incoming');
          setRequestId(incoming.id);
        } else if (outgoing) {
          setRelationship('outgoing');
          setRequestId(outgoing.id);
        }
      }
    }).catch((requestError: unknown) => {
      if (active) setError(message(requestError));
    }).finally(() => { if (active) setLoading(false); });

    const socket = connectChatSocket();
    peerSocketRef.current = socket;
    socket.on('connect', () => socket.emit('presence:sync'));
    socket.on('presence:snapshot', (snapshot) => {
      const current = snapshot.find((item) => item.userId === peerIdRef.current);
      if (current) setOnline(current.online);
    });
    socket.on('presence:update', (update) => {
      if (update.userId === peerIdRef.current) setOnline(update.online);
    });
    socket.on('friends:updated', () => {
      void fetchFriends().then((friends: FriendState) => {
        const incoming = friends.incomingRequests.find((item) => item.user.username === username);
        const outgoing = friends.outgoingRequests.find((item) => item.user.username === username);
        if (incoming) {
          setRelationship('incoming');
          setRequestId(incoming.id);
        } else if (outgoing) {
          setRelationship('outgoing');
          setRequestId(outgoing.id);
        } else if (friends.friends.some((friend) => friend.username === username)) {
          setRelationship('friends');
          setRequestId(null);
        } else {
          setRelationship('none');
          setRequestId(null);
        }
      }).catch((requestError: unknown) => setError(message(requestError)));
    });
    return () => {
      active = false;
      peerIdRef.current = null;
      peerSocketRef.current = null;
      socket.disconnect();
    };
  }, [username]);

  async function act(action: () => Promise<unknown>, nextRelationship: FriendRelationship, noticeText: string): Promise<boolean> {
    setBusy(true);
    setError('');
    try {
      await action();
      setRelationship(nextRelationship);
      setRequestId(null);
      setNotice(noticeText);
      return true;
    } catch (requestError) {
      setError(message(requestError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage() {
    if (!profile) return;
    setBusy(true);
    try {
      const conversation = await startConversation(csrfToken, profile.username);
      onNavigate(`/?conversation=${encodeURIComponent(conversation.id)}`);
    } catch (requestError) {
      setError(message(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function confirmProfileAction() {
    if (!profile || !pendingAction) return;
    const action = pendingAction;
    const completed = await act(
      () => action === 'remove'
        ? removeFriend(csrfToken, profile.id)
        : blockUser(csrfToken, profile.id),
      'none',
      action === 'remove' ? 'Friend removed.' : 'User blocked.'
    );
    setPendingAction(null);
    if (completed && action === 'block') onNavigate('/friends?tab=blocked');
  }

  return (
    <div className="people-layout">
      <PrivateNavigation user={user} active="friends" authBusy={authBusy} onNavigate={onNavigate} onSignOut={onSignOut} />
      <main className="people-main profile-main">
        <button className="profile-back-link" type="button" onClick={() => onNavigate('/friends')}><ArrowLeft size={15} /> Back to Friends</button>
        {loading ? (
          <div className="people-loading"><LoaderCircle className="loading-icon" size={22} /> Loading profile…</div>
        ) : profile ? (
          <>
            <ProfileHero profile={profile} />
            {error && <p className="people-alert" role="alert">{error}</p>}
            {notice && <p className="people-notice" role="status">{notice}</p>}
            <section className="people-panel public-profile-details">
              <span className={`profile-status${online ? ' online' : ''}`}><i />{online ? 'Online' : online === false ? 'Offline' : 'Status unavailable'}</span>
              <p>{profile.bio || 'This person has not added a bio yet.'}</p>
              <small>Member since {new Date(profile.createdAt).toLocaleDateString()}</small>
              <div className="people-panel-actions">
                {relationship === 'none' && (
                  <button className="people-primary-button" type="button" onClick={() => void act(
                    () => sendFriendRequest(csrfToken, profile.username), 'outgoing', 'Friend request sent.'
                  )} disabled={busy}>
                    {busy ? <LoaderCircle className="loading-icon" size={15} /> : <Check size={15} />} Add Friend
                  </button>
                )}
                {relationship === 'incoming' && requestId && (
                  <>
                    <button className="people-primary-button" type="button" onClick={() => void act(
                      () => acceptFriendRequest(csrfToken, requestId), 'friends', 'Friend request accepted.'
                    )} disabled={busy}><Check size={15} /> Accept Request</button>
                    <button className="people-secondary-button" type="button" onClick={() => void act(
                      () => deleteFriendRequest(csrfToken, requestId), 'none', 'Friend request rejected.'
                    )} disabled={busy}><X size={15} /> Reject</button>
                  </>
                )}
                {relationship === 'outgoing' && requestId && (
                  <button className="people-secondary-button" type="button" onClick={() => void act(
                    () => deleteFriendRequest(csrfToken, requestId), 'none', 'Friend request cancelled.'
                  )} disabled={busy}><X size={15} /> Cancel Request</button>
                )}
                {relationship === 'friends' && (
                  <>
                    <button className="people-primary-button" type="button" onClick={() => void sendMessage()} disabled={busy}><MessageCircle size={15} /> Message</button>
                    <button className="people-secondary-button" type="button" onClick={() => setPendingAction('remove')} disabled={busy}><X size={15} /> Remove Friend</button>
                  </>
                )}
                <button className="people-secondary-button" type="button" onClick={() => setPendingAction('block')} disabled={busy}><X size={15} /> Block User</button>
              </div>
            </section>
          </>
        ) : <p className="people-alert" role="alert">This profile is unavailable.</p>}
      </main>
      {pendingAction && profile && (
        <PeopleConfirmDialog
          title={pendingAction === 'remove' ? 'Remove friend?' : 'Block user?'}
          description={pendingAction === 'remove'
            ? `Remove ${profile.displayName} from your friends?`
            : `${profile.displayName} will be removed from your friends and will not be able to contact you.`}
          confirmLabel={pendingAction === 'remove' ? 'Remove friend' : 'Block user'}
          busy={busy}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void confirmProfileAction()}
        />
      )}
    </div>
  );
}
