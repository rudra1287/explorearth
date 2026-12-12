import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from 'node:crypto';

export function createSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createCsrfToken(secret: string): { token: string; cookie: string } {
  const token = randomBytes(32).toString('base64url');
  const signature = createHmac('sha256', secret).update(token).digest('hex');

  return { token, cookie: `${token}.${signature}` };
}

export function verifyCsrfToken(secret: string, cookie: unknown, provided: unknown): boolean {
  if (typeof cookie !== 'string' || typeof provided !== 'string') return false;

  const [token, signature, extra] = cookie.split('.');
  if (!token || !signature || extra || !/^[\w-]{43}$/.test(token)) return false;

  const expectedSignature = createHmac('sha256', secret).update(token).digest('hex');
  return safeEqual(token, provided) && safeEqual(signature, expectedSignature);
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
