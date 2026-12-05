import assert from 'node:assert/strict';
import test from 'node:test';
import { createCsrfToken, verifyCsrfToken } from '../security.js';

test('CSRF token requires a valid signed cookie and matching request token', () => {
  const { token, cookie } = createCsrfToken('test-secret');

  assert.equal(verifyCsrfToken('test-secret', cookie, token), true);
  assert.equal(verifyCsrfToken('different-secret', cookie, token), false);
  assert.equal(verifyCsrfToken('test-secret', cookie, 'attacker-token'), false);
  assert.equal(verifyCsrfToken('test-secret', `${token}.invalid`, token), false);
});
