import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { createCallIceServers } from './call-ice.js';

test('TURN credentials are short-lived, user-bound, and signed with the shared secret', () => {
  const now = 1_800_000_000_000;
  const [cloudflare, google, turn] = createCallIceServers(
    'user_123',
    ['turn:relay.example.test:3478?transport=udp'],
    'turn-test-secret',
    now
  );
  const expiry = Math.floor(now / 1000) + 3600;
  const username = `${expiry}:user_123`;

  assert.deepEqual(cloudflare.urls, ['stun:stun.cloudflare.com:3478']);
  assert.deepEqual(google.urls, ['stun:stun.l.google.com:19302']);
  assert.deepEqual(turn.urls, ['turn:relay.example.test:3478?transport=udp']);
  assert.equal(turn.username, username);
  assert.equal(
    turn.credential,
    createHmac('sha1', 'turn-test-secret').update(username).digest('base64')
  );
});

test('STUN-only mode does not return TURN credentials', () => {
  const servers = createCallIceServers('user_123', [], '', 1_800_000_000_000);
  assert.equal(servers.length, 2);
  assert.ok(servers.every((server) => server.username === undefined && server.credential === undefined));
});
