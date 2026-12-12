import { z } from 'zod';

const username = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Username must be at least 3 characters.')
  .max(24, 'Username must be 24 characters or fewer.')
  .regex(/^[a-z0-9_]+$/, 'Use only letters, numbers, and underscores.');

const password = z
  .string()
  .min(12, 'Password must be at least 12 characters.')
  .max(72, 'Password must be 72 characters or fewer.')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password is too long.');

const loginPassword = z
  .string()
  .min(1, 'Password is required.')
  .max(72, 'Password must be 72 characters or fewer.')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password is too long.');

export const registerSchema = z.object({
  username,
  displayName: z.string().trim().min(1).max(50),
  password,
  remember: z.boolean().optional().default(false)
});

export const loginSchema = z.object({
  username,
  password: loginPassword,
  remember: z.boolean().optional().default(false)
});
