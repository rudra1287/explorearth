import assert from 'node:assert/strict';
import test from 'node:test';
import { friendSearchSchema, friendshipIdSchema } from './validation.js';

test('friend search trims username and display-name queries', () => {
  assert.equal(friendSearchSchema.parse('  Alex_7 '), 'Alex_7');
  assert.equal(friendSearchSchema.parse('  Alex Morgan '), 'Alex Morgan');
});

test('friend search rejects short or overlong queries', () => {
  assert.equal(friendSearchSchema.safeParse('a').success, false);
  assert.equal(friendSearchSchema.safeParse('x'.repeat(51)).success, false);
});

test('friend request ids are bounded strings', () => {
  assert.equal(friendshipIdSchema.safeParse('friend_request_123').success, true);
  assert.equal(friendshipIdSchema.safeParse('x'.repeat(31)).success, false);
});
