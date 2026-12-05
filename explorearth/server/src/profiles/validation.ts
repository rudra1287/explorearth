import { z } from 'zod';
import { detectContentType } from '../chat/uploads.js';

export const MAX_PROFILE_IMAGE_SIZE = 2 * 1024 * 1024;
export const profileSchema = z.object({
  username: z.string().trim().toLowerCase().min(3).max(24).regex(/^[a-z0-9_]+$/).optional(),
  displayName: z.string().trim().min(1).max(50),
  bio: z.string().trim().max(160)
}).strict();
export const profileSettingsSchema = z.object({
  visibility: z.enum(['FRIENDS', 'PUBLIC']),
  showOnline: z.boolean(),
  showLastSeen: z.boolean(),
  readReceipts: z.boolean(),
  notifications: z.boolean()
}).strict();
export const profileUsernameSchema = z.string().trim().toLowerCase().min(3).max(24).regex(/^[a-z0-9_]+$/);

export function detectProfileImageType(data: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const contentType = detectContentType(data);
  return contentType === 'image/png' || contentType === 'image/jpeg' || contentType === 'image/webp'
    ? contentType
    : null;
}

export const profileUserIdSchema = z.string().min(1).max(30);
