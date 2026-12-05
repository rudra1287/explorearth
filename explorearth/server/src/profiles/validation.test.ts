import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectProfileImageType,
  MAX_PROFILE_IMAGE_SIZE,
  profileSchema,
  profileSettingsSchema,
  profileUsernameSchema,
  profileUserIdSchema
} from './validation.js';

test('profile updates validate display name and bounded bio', () => {
  assert.deepEqual(
    profileSchema.parse({ displayName: '  Explorer  ', bio: '  Loves the ocean  ' }),
    { displayName: 'Explorer', bio: 'Loves the ocean' }
  );
  assert.equal(profileSchema.safeParse({ displayName: '', bio: '' }).success, false);
  assert.equal(profileSchema.safeParse({ displayName: 'Explorer', bio: 'x'.repeat(161) }).success, false);
  assert.equal(profileSchema.safeParse({ displayName: 'Explorer', bio: '', admin: true }).success, false);
});

test('profile photo detection permits only PNG, JPEG, and WebP signatures', () => {
  assert.equal(detectProfileImageType(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
  assert.equal(detectProfileImageType(Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg');
  assert.equal(detectProfileImageType(Buffer.from('RIFF0000WEBP')), 'image/webp');
  assert.equal(detectProfileImageType(Buffer.from('GIF89a')), null);
  assert.equal(detectProfileImageType(Buffer.from('<svg></svg>')), null);
  assert.equal(MAX_PROFILE_IMAGE_SIZE, 2 * 1024 * 1024);
});

test('profile user ids are bounded', () => {
  assert.equal(profileUserIdSchema.safeParse('user_123').success, true);
  assert.equal(profileUserIdSchema.safeParse('x'.repeat(31)).success, false);
});

test('profile usernames and privacy settings are validated', () => {
  assert.equal(profileUsernameSchema.safeParse('explorer_7').success, true);
  assert.equal(profileUsernameSchema.safeParse('Bad Name').success, false);
  assert.equal(profileSettingsSchema.safeParse({
    visibility: 'PUBLIC',
    showOnline: false,
    showLastSeen: false,
    readReceipts: true,
    notifications: false
  }).success, true);
  assert.equal(profileSettingsSchema.safeParse({
    visibility: 'EVERYONE',
    showOnline: true,
    showLastSeen: true,
    readReceipts: true,
    notifications: true
  }).success, false);
});
