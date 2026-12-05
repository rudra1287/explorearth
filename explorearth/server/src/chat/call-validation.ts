import { z } from 'zod';
import { conversationIdSchema } from './validation.js';

const callIdSchema = z.string().uuid();

const signalSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['offer', 'answer']),
    sdp: z.string().min(1).max(100_000)
  }).strict(),
  z.object({
    type: z.literal('ice-candidate'),
    candidate: z.string().max(4096),
    sdpMid: z.string().max(256).nullable(),
    sdpMLineIndex: z.number().int().min(0).max(65_535).nullable(),
    usernameFragment: z.string().max(256).nullable().optional()
  }).strict()
]);

export const startCallSchema = z.object({
  conversationId: conversationIdSchema,
  media: z.enum(['audio', 'video'])
}).strict();

export const callIdPayloadSchema = z.object({
  callId: callIdSchema
}).strict();

export const callSignalPayloadSchema = z.object({
  callId: callIdSchema,
  signal: signalSchema
}).strict();
