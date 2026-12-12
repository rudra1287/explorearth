import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callIdPayloadSchema,
  callSignalPayloadSchema,
  startCallSchema
} from './call-validation.js';

test('call starts require a conversation and supported media type', () => {
  assert.equal(
    startCallSchema.safeParse({ conversationId: 'conversation_123', media: 'video' }).success,
    true
  );
  assert.equal(
    startCallSchema.safeParse({ conversationId: 'conversation_123', media: 'screen' }).success,
    false
  );
  assert.equal(
    startCallSchema.safeParse({ conversationId: 'conversation_123', media: 'audio', peerId: 'forged' }).success,
    false
  );
});

test('call controls and WebRTC signals are bounded and strictly shaped', () => {
  const callId = 'c0a80123-0000-4000-8000-000000000000';
  assert.equal(callIdPayloadSchema.safeParse({ callId }).success, true);
  assert.equal(callIdPayloadSchema.safeParse({ callId: 'invalid' }).success, false);
  assert.equal(
    callSignalPayloadSchema.safeParse({
      callId,
      signal: { type: 'offer', sdp: 'v=0' }
    }).success,
    true
  );
  assert.equal(
    callSignalPayloadSchema.safeParse({
      callId,
      signal: { type: 'ice-candidate', candidate: '', sdpMid: null, sdpMLineIndex: null }
    }).success,
    true
  );
  assert.equal(
    callSignalPayloadSchema.safeParse({
      callId,
      signal: { type: 'offer', sdp: 'v=0', peerId: 'forged' }
    }).success,
    false
  );
});
