import { z } from "zod";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../users/index.js";

const accountId = z.coerce.number().int().positive();
const userId = z.coerce.number().int().positive();

/** Omit `accountId` to act on the global switch. */
export const activateBody = z.object({
  accountId: accountId.optional(),
  reason: z.string().trim().min(3).max(200),
});

export const clearQuery = z.object({ accountId: accountId.optional() });

export const userIdParam = z.object({ userId });

const role = z.enum(["admin", "operator"]);
const password = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH);

export const createUserBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password,
  role: role.default("operator"),
});

export const updateUserBody = z
  .object({ role: role.optional(), disabled: z.boolean().optional() })
  .refine((v) => v.role !== undefined || v.disabled !== undefined, "send a role, disabled, or both");

export const resetPasswordBody = z.object({ password });

export const connectAccountBody = z.object({
  token: z.string().trim().min(8).max(512),
  label: z.string().trim().min(1).max(80).optional(),
  tokenGeneratedAt: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
});
