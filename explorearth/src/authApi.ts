export type AuthUser = {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
};

export type ProfileRecord = AuthUser & {
  coverUrl: string | null;
  createdAt: string;
};

export type ProfileSettings = {
  visibility: 'FRIENDS' | 'PUBLIC';
  showOnline: boolean;
  showLastSeen: boolean;
  readReceipts: boolean;
  notifications: boolean;
};

export type AccountSession = {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

export const MAX_PROFILE_IMAGE_SIZE = 2 * 1024 * 1024;
export const MAX_PROFILE_COVER_SIZE = 10 * 1024 * 1024;

export class AuthApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AuthApiError';
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseUser(value: unknown): AuthUser {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.username !== 'string'
    || typeof value.displayName !== 'string'
    || typeof value.bio !== 'string'
    || (value.avatarUrl !== null && typeof value.avatarUrl !== 'string')
  ) {
    throw new AuthApiError('The server returned an invalid account response.', 502);
  }

  return {
    id: value.id,
    username: value.username,
    displayName: value.displayName,
    bio: value.bio,
    avatarUrl: value.avatarUrl
  };
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  if ([502, 503, 504].includes(response.status)) {
    throw new AuthApiError(
      'Authentication service is unavailable. Start the backend and PostgreSQL, then retry.',
      response.status
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AuthApiError('The server returned an invalid response.', response.status);
  }

  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : 'The request could not be completed.';
    throw new AuthApiError(message, response.status);
  }

  return payload;
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init
  });
  return readResponse(response);
}

export async function fetchCsrfToken(): Promise<string> {
  const payload = await request('/api/auth/csrf');
  if (!isRecord(payload) || typeof payload.csrfToken !== 'string') {
    throw new AuthApiError('Unable to verify this request with the server.', 502);
  }
  return payload.csrfToken;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  try {
    const payload = await request('/api/auth/session');
    if (!isRecord(payload)) {
      throw new AuthApiError('The server returned an invalid account response.', 502);
    }
    return parseUser(payload.user);
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 401) return null;
    throw error;
  }
}

export async function signIn(
  csrfToken: string,
  credentials: { username: string; password: string; remember: boolean }
): Promise<AuthUser> {
  const payload = await request('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify(credentials)
  });

  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid account response.', 502);
  }
  return parseUser(payload.user);
}

export async function register(
  csrfToken: string,
  credentials: { username: string; displayName: string; password: string; remember: boolean }
): Promise<AuthUser> {
  const payload = await request('/api/auth/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify(credentials)
  });

  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid account response.', 502);
  }
  return parseUser(payload.user);
}

export async function fetchUserProfile(userId: string): Promise<AuthUser> {
  const payload = await request(`/api/profiles/${encodeURIComponent(userId)}`);
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseUser(payload.profile);
}

function parseProfileRecord(value: unknown): ProfileRecord {
  if (
    !isRecord(value)
    || typeof value.coverUrl !== 'string' && value.coverUrl !== null
    || typeof value.createdAt !== 'string'
  ) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return { ...parseUser(value), coverUrl: value.coverUrl, createdAt: value.createdAt };
}

export async function fetchMyProfile(): Promise<ProfileRecord> {
  const payload = await request('/api/profiles/me');
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseProfileRecord(payload.profile);
}

export async function fetchPublicProfile(username: string): Promise<ProfileRecord> {
  const payload = await request(`/api/profiles/username/${encodeURIComponent(username)}`);
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseProfileRecord(payload.profile);
}

export async function updateUserProfile(
  csrfToken: string,
  profile: { username?: string; displayName: string; bio: string }
): Promise<AuthUser> {
  const payload = await request('/api/profiles/me', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify(profile)
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseUser(payload.profile);
}

function parseProfileSettings(value: unknown): ProfileSettings {
  if (
    !isRecord(value)
    || (value.visibility !== 'FRIENDS' && value.visibility !== 'PUBLIC')
    || typeof value.showOnline !== 'boolean'
    || typeof value.showLastSeen !== 'boolean'
    || typeof value.readReceipts !== 'boolean'
    || typeof value.notifications !== 'boolean'
  ) {
    throw new AuthApiError('The server returned invalid profile settings.', 502);
  }
  return {
    visibility: value.visibility,
    showOnline: value.showOnline,
    showLastSeen: value.showLastSeen,
    readReceipts: value.readReceipts,
    notifications: value.notifications
  };
}

export async function fetchProfileSettings(): Promise<ProfileSettings> {
  const payload = await request('/api/profiles/me/settings');
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned invalid profile settings.', 502);
  }
  return parseProfileSettings(payload.settings);
}

export async function updateProfileSettings(
  csrfToken: string,
  settings: ProfileSettings
): Promise<ProfileSettings> {
  const payload = await request('/api/profiles/me/settings', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify(settings)
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned invalid profile settings.', 502);
  }
  return parseProfileSettings(payload.settings);
}

export async function uploadProfilePhoto(csrfToken: string, file: File): Promise<AuthUser> {
  const formData = new FormData();
  formData.append('avatar', file);
  const payload = await request('/api/profiles/me/avatar', {
    method: 'PUT',
    headers: { 'X-CSRF-Token': csrfToken },
    body: formData
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseUser(payload.profile);
}

export async function removeProfilePhoto(csrfToken: string): Promise<AuthUser> {
  const payload = await request('/api/profiles/me/avatar', {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseUser(payload.profile);
}

export async function uploadProfileCover(csrfToken: string, file: File): Promise<ProfileRecord> {
  const formData = new FormData();
  formData.append('cover', file);
  const payload = await request('/api/profiles/me/cover', {
    method: 'PUT',
    headers: { 'X-CSRF-Token': csrfToken },
    body: formData
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseProfileRecord(payload.profile);
}

export async function removeProfileCover(csrfToken: string): Promise<ProfileRecord> {
  const payload = await request('/api/profiles/me/cover', {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
  if (!isRecord(payload)) {
    throw new AuthApiError('The server returned an invalid profile response.', 502);
  }
  return parseProfileRecord(payload.profile);
}

export async function signOut(csrfToken: string): Promise<void> {
  await request('/api/auth/logout', {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export async function fetchAccountSessions(): Promise<AccountSession[]> {
  const payload = await request('/api/account/sessions');
  if (!isRecord(payload) || !Array.isArray(payload.sessions)) {
    throw new AuthApiError('The server returned an invalid session list.', 502);
  }
  return payload.sessions.map((session) => {
    if (
      !isRecord(session)
      || typeof session.id !== 'string'
      || typeof session.createdAt !== 'string'
      || typeof session.expiresAt !== 'string'
      || typeof session.current !== 'boolean'
    ) {
      throw new AuthApiError('The server returned an invalid session list.', 502);
    }
    return {
      id: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      current: session.current
    };
  });
}

export async function revokeAccountSession(csrfToken: string, sessionId: string): Promise<void> {
  await request(`/api/account/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken }
  });
}

export async function changeAccountPassword(
  csrfToken: string,
  passwords: { currentPassword: string; newPassword: string }
): Promise<void> {
  await request('/api/account/password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify(passwords)
  });
}

export async function deleteAccount(csrfToken: string, password: string): Promise<void> {
  await request('/api/account', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken
    },
    body: JSON.stringify({ password })
  });
}
