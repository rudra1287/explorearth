import assert from 'node:assert/strict';
import test from 'node:test';
import { accountDeleteSchema, passwordChangeSchema, sessionIdSchema } from './validation.js';

test('password changes require a current password and a strong bounded replacement', () => {
  assert.equal(passwordChangeSchema.safeParse({
    currentPassword: 'existing',
    newPassword: 'A-new-password-123'
  }).success, true);
  assert.equal(passwordChangeSchema.safeParse({
    currentPassword: 'existing',
    newPassword: 'short'
  }).success, false);
  assert.equal(passwordChangeSchema.safeParse({
    currentPassword: 'existing',
    newPassword: '€'.repeat(25)
  }).success, false);
});

test('account deletion requires a password and sessions use bounded ids', () => {
  assert.equal(accountDeleteSchema.safeParse({ password: 'existing' }).success, true);
  assert.equal(accountDeleteSchema.safeParse({ password: '' }).success, false);
  assert.equal(sessionIdSchema.safeParse('session_123').success, true);
  assert.equal(sessionIdSchema.safeParse('x'.repeat(31)).success, false);
});
