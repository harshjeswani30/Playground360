import { z } from 'zod';
import { PLAYGROUND_ROLES, WORKSPACE_ROLES, EDITING_MODES } from '../permissions/roles.js';

/**
 * Shared primitives. Every API boundary parses its input through these, so
 * validation semantics can never drift between routes.
 */

export const idSchema = z
  .string()
  .regex(/^[a-z]{3}_[0-9a-z]{20,40}$/, 'Invalid identifier');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(254)
  .email('Enter a valid email address');

/**
 * Password policy. Length is the dominant factor in resistance to offline
 * cracking, so we require 12+ rather than a short password with character-class
 * gymnastics. We also reject the most common leaked passwords.
 */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '123456789012', 'qwertyuiop12',
  'administrator', 'letmein12345', 'welcome12345', 'iloveyou1234', 'playground12',
]);

export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(200, 'That password is too long')
  .refine((value) => !COMMON_PASSWORDS.has(value.toLowerCase()), {
    message: 'That password is too common. Choose something less guessable.',
  })
  .refine((value) => !/^(.)\1+$/.test(value), {
    message: 'That password is too simple.',
  });

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(80, 'Name is too long')
  // Strip control characters and bidi overrides that can spoof names in the UI.
  .refine((value) => !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value), {
    message: 'Name contains characters that are not allowed',
  });

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'Use lowercase letters, numbers and hyphens');

export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid colour');

export const urlSchema = z
  .string()
  .trim()
  .url('Enter a valid URL')
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), { message: 'Only http(s) URLs are allowed' });

/** Bounded free text used for descriptions, instructions and notes. */
export const richTextSchema = z.string().max(20_000);
export const shortTextSchema = z.string().trim().max(500);

export const paginationSchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export const playgroundRoleSchema = z.enum(PLAYGROUND_ROLES);
export const editingModeSchema = z.enum(EDITING_MODES);

/**
 * Assignable roles exclude the top role of each scope: ownership and host
 * transfer are separate, explicit, audited flows.
 */
export const assignableWorkspaceRoleSchema = z.enum(['ADMIN', 'MEMBER', 'GUEST']);
export const assignablePlaygroundRoleSchema = z.enum(['CO_HOST', 'EDITOR', 'PARTICIPANT', 'VIEWER']);

export const isoDateSchema = z.string().datetime({ offset: true });

/** Finite number guard — rejects NaN/Infinity that would corrupt geometry. */
export const finiteNumber = z.number().finite();

/** World coordinate. Bounded so a hostile client cannot push objects to 1e308. */
export const worldCoordinate = finiteNumber.min(-1e7).max(1e7);
export const worldSize = finiteNumber.min(0).max(2e7);
export const zoomSchema = finiteNumber.min(0.01).max(64);

export const pointSchema = z.object({ x: worldCoordinate, y: worldCoordinate });

export const rectSchema = z.object({
  x: worldCoordinate,
  y: worldCoordinate,
  width: worldSize,
  height: worldSize,
});

export const viewportSchema = z.object({
  x: worldCoordinate,
  y: worldCoordinate,
  zoom: zoomSchema,
  width: finiteNumber.min(0).max(20000),
  height: finiteNumber.min(0).max(20000),
});

/**
 * Formats a ZodError into the `details` shape carried by AppError so the client
 * can highlight individual fields.
 */
export function formatZodError(error: z.ZodError): Record<string, string[]> {
  const details: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_';
    (details[path] ??= []).push(issue.message);
  }
  return details;
}
