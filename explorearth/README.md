# Explorearth

Explorearth combines an interactive Earth-exploration site with a private area
revealed by clicking the Earth five times within four seconds. The gesture is
discovery only; it is not an authentication or access-control mechanism.

## Run in GitHub Codespaces

From the repository root, paste:

```bash
cd explorearth
cp .env.example .env
npm install
npm run db:up
npm run db:migrate
npm run dev
```

Open the forwarded Vite port shown in the Codespaces **Ports** tab. The `dev`
script starts the Vite frontend and local API together. PostgreSQL runs in
Docker Compose.

If port `5432` is already in use, change `POSTGRES_PORT` in `.env` and update
the port in `DATABASE_URL` to match before starting the database.

## Checks

```bash
npm test
npm run lint
npm run build
```

The production build includes the frontend and compiled API. The API requires
`DATABASE_URL` at startup.

## Phase 2 authentication

- Register with a unique username, display name, and a password of at least 12
  characters.
- Log in and optionally keep the session for 30 days.
- Passwords are bcrypt-hashed. Session cookies are HTTP-only, same-site, and
  secure in production. Only SHA-256 hashes of opaque session tokens are stored
  in PostgreSQL.
- State-changing authentication requests require an HMAC-verified CSRF token.
  Login and registration requests are rate-limited.
- Protected session verification is performed by the API, not by trusting
  client-side state.

## Phase 3 private messaging

- Start one-to-one conversations with accepted friends from the signed-in chat
  window.
- Conversation lists and message history are stored in PostgreSQL; new text
  messages are delivered live over an authenticated Socket.IO connection.
- The API checks conversation membership for history requests, room joins, and
  message sends. The five-click Earth gesture does not bypass authentication.
- Either participant can delete a conversation for both people from its details
  panel. This permanently deletes its messages and attachments but leaves their
  friendship intact; deletion requires confirmation.
- Message bodies are stored as ordinary database text; this phase does not
  provide end-to-end encryption.

## Phase 4 friends and requests

- Search usernames and send friend requests from the Friends tab.
- Accept or decline incoming requests; cancel outgoing pending requests.
- Dedicated `/friends` page separates all friends, online friends, incoming and
  outgoing requests, blocked users, and user discovery. Friends can be removed
  or blocked; blocked users cannot exchange requests, messages, or profile data.
- Direct conversations require an accepted friendship, enforced by the API and
  live messaging server. Existing conversation pairs are migrated as accepted
  friends so previous chats remain available.

## Phase 5 presence and typing

- Online/offline and last-seen status are shared only with accepted friends.
- Presence tracks multiple active sockets for a user, and last-seen timestamps
  are persisted in PostgreSQL.
- Typing indicators are transient, relayed only inside an authorized
  conversation room, and are not stored.

## Phase 6 audio and video calls

- One-to-one calls can be started from a conversation with an online accepted
  friend. Incoming calls can be accepted or declined; active calls include
  microphone and camera controls.
- WebRTC carries media between browsers; authenticated Socket.IO relays call
  setup signals only. Call state and media are not stored.
- Calls need HTTPS (or localhost) and permission to use the selected devices.
  STUN helps browsers discover direct routes; a TURN relay is required on some
  networks. Configure `TURN_URLS` (comma-separated `turn:`/`turns:` URLs) and
  `TURN_SHARED_SECRET` from a coturn deployment using TURN REST API
  credentials. The authenticated API provides short-lived user-bound
  credentials, and the client retries ICE once if a route fails. Direct
  peer-to-peer connections can expose network addresses to the other
  participant.

For production, set `NODE_ENV=production`, provide a `CSRF_SECRET` with at least
32 random bytes, use HTTPS, and configure `TRUST_PROXY=1` only when running
behind a trusted reverse proxy. Do not reuse the example database password or
deploy `.env.example` values.

## Current scope

Implemented: the responsive Earth Explorer, interactive globe and cloud layer,
saved theme choice, five-click discovery gesture, registration, login, logout,
server-verified sessions, and authenticated one-to-one text conversations with
persistent history and live delivery, friend search and requests, friends-only
online/last-seen status, transient typing indicators, and private image/file
attachments stored with their messages, plus microphone-recorded voice messages
with in-chat audio playback, message editing and delete-for-everyone, and
six common emoji reactions. Either participant can delete the full conversation
history and attachments for both people while keeping the friendship. The
responsive chat dashboard also includes a
conversation details panel with participant presence, shared attachments, and
search across the 100 most recent loaded messages.

Implemented: editable user profiles with display names, a 160-character bio,
and private PNG/JPEG/WebP profile photos (2 MB maximum). Profile details and
photos are only available to the account owner, accepted friends, or viewers
allowed by the profile's public-visibility setting. The separate `/profile`
page supports username changes, profile and cover images, and bio editing.
`/users/:username` shows privacy-authorized profiles. `/settings` manages profile
visibility, online/last-seen privacy, preferences, passwords, active sessions,
blocked users, and account deletion.

Implemented: authenticated, accepted-friend audio/video calls with WebRTC.
Not implemented yet: read receipts and push notifications. Attachments are
limited to 8 MB each; images with verified PNG, JPEG, GIF, or WebP signatures
can be previewed, supported audio recordings play in chat, and other files are
downloaded. Voice recording requires microphone permission and a secure browser
context (HTTPS or localhost). Attachment access requires an authenticated
conversation member with an accepted friendship. Message authors can edit or
delete their own messages for both participants; either participant can react
with the supported emoji set. Earth
textures load from public image URLs and require an internet connection.
