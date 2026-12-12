import { z } from 'zod';

export const friendSearchSchema = z
  .string()
  .trim()
  .min(2)
  .max(50);

export const friendshipIdSchema = z.string().min(1).max(30);
