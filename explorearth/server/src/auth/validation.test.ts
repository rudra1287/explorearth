import assert from 'node:assert/strict';
import test from 'node:test';
import { loginSchema, registerSchema } from './validation.js';

test('registration normalizes usernames and validates required profile fields', () => {
  const result = registerSchema.safeParse({
    username: '  Explorer_1 ',
    displayName: '  Explorer One ',
    password: 'a-secure-passphrase',
    remember: true
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.username, 'explorer_1');
    assert.equal(result.data.displayName, 'Explorer One');
    assert.equal(result.data.remember, true);
  }
});

test('registration rejects weak passwords and invalid usernames', () => {
  assert.equal(registerSchema.safeParse({
    username: 'ab',
    displayName: 'Explorer',
    password: 'short'
  }).success, false);
});

test('login accepts a shorter existing password and defaults remember to false', () => {
  const result = loginSchema.safeParse({
    username: 'EXPLORER',
    password: 'shortpass'
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.username, 'explorer');
    assert.equal(result.data.remember, false);
  }
});
