import { z } from 'zod';

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(24)
  .regex(/^[a-z0-9_]+$/);

export const conversationIdSchema = z.string().min(1).max(30);
export const messageIdSchema = z.string().min(1).max(30);

export const messageEditSchema = z.object({
  body: z.string().trim().min(1).max(4000)
}).strict();

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export const messageReactionSchema = z.enum(REACTION_EMOJIS);

export const messageSchema = z.object({
  conversationId: conversationIdSchema,
  body: z.string().trim().min(1).max(4000)
}).strict();

export const typingUpdateSchema = z.object({
  conversationId: conversationIdSchema,
  isTyping: z.boolean()
}).strict();

export const attachmentCaptionSchema = z.string().trim().max(4000);
