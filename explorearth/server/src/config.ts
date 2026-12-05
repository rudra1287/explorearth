import 'dotenv/config';
import { randomBytes } from 'node:crypto';

const isProduction = process.env.NODE_ENV === 'production';
const csrfSecret = process.env.CSRF_SECRET ?? (isProduction ? '' : randomBytes(32).toString('hex'));
const turnUrls = (process.env.TURN_URLS ?? '')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);
const turnSharedSecret = process.env.TURN_SHARED_SECRET ?? '';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set before starting the API server.');
}

if (isProduction && csrfSecret.length < 64) {
  throw new Error('Set CSRF_SECRET to at least 32 random bytes in production.');
}

if (turnUrls.length > 0 && turnSharedSecret.length < 32) {
  throw new Error('TURN_SHARED_SECRET must be at least 32 characters when TURN_URLS are configured.');
}
if (turnSharedSecret && turnUrls.length === 0) {
  throw new Error('TURN_URLS is required when TURN_SHARED_SECRET is configured.');
}
if (turnUrls.some((url) => !/^turns?:/i.test(url))) {
  throw new Error('TURN_URLS must contain only turn: or turns: URLs.');
}

const port = Number.parseInt(process.env.PORT ?? '3001', 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port.');
}

export const config = {
  csrfSecret,
  isProduction,
  port,
  turnUrls,
  turnSharedSecret,
  trustProxy: process.env.TRUST_PROXY === '1'
};
