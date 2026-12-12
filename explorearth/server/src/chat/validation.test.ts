import assert from 'node:assert/strict';
import test from 'node:test';
import {
  messageEditSchema,
  messageReactionSchema,
  REACTION_EMOJIS,
  typingUpdateSchema
} from './validation.js';

test('typing updates require a conversation id and boolean state', () => {
  assert.deepEqual(
    typingUpdateSchema.parse({ conversationId: 'conversation_123', isTyping: true }),
    { conversationId: 'conversation_123', isTyping: true }
  );
  assert.equal(typingUpdateSchema.safeParse({ conversationId: 'conversation_123', isTyping: 'true' }).success, false);
  assert.equal(typingUpdateSchema.safeParse({ conversationId: 'conversation_123', isTyping: true, userId: 'forged' }).success, false);
});

test('message edits require non-empty text within the message limit', () => {
  assert.deepEqual(messageEditSchema.parse({ body: '  corrected  ' }), { body: 'corrected' });
  assert.equal(messageEditSchema.safeParse({ body: '   ' }).success, false);
  assert.equal(messageEditSchema.safeParse({ body: 'valid', senderId: 'forged' }).success, false);
  assert.equal(messageEditSchema.safeParse({ body: 'x'.repeat(4001) }).success, false);
});

test('message reactions are restricted to the supported emoji set', () => {
  for (const emoji of REACTION_EMOJIS) assert.equal(messageReactionSchema.parse(emoji), emoji);
  assert.equal(messageReactionSchema.safeParse('🔥').success, false);
});
