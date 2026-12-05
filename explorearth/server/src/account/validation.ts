import { z } from 'zod';

export const sessionIdSchema = z.string().min(1).max(30);
const passwordSchema = z.string()
  .min(12)
  .max(72)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72);

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(72),
  newPassword: passwordSchema
}).strict();

export const accountDeleteSchema = z.object({
  password: z.string().min(1).max(72)
}).strict();
