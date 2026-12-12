import { createHmac } from 'node:crypto';

export type CallIceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

const STUN_SERVERS: CallIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478'] },
  { urls: ['stun:stun.l.google.com:19302'] }
];

export function createCallIceServers(
  userId: string,
  turnUrls: string[],
  turnSharedSecret: string,
  now = Date.now()
): CallIceServer[] {
  if (turnUrls.length === 0) return STUN_SERVERS;

  const username = `${Math.floor(now / 1000) + 60 * 60}:${userId}`;
  const credential = createHmac('sha1', turnSharedSecret)
    .update(username)
    .digest('base64');

  return [
    ...STUN_SERVERS,
    { urls: turnUrls, username, credential }
  ];
}
