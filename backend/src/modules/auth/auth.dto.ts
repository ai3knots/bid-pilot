import { z } from "zod";

export const loginBody = z.object({
  email: z.string().trim().min(3).max(254),
  // Length limits stop absurd inputs reaching the hasher; the password policy itself applies only when one is set.
  password: z.string().min(1).max(256),
  /** Stay signed in for the longer "remember me" lifetime instead of the default. */
  rememberMe: z.boolean().default(false),
});

/** The six digits an authenticator app shows (spaces are allowed, as apps often group them). */
const totpCode = z.string().trim().regex(/^\d{3} ?\d{3}$/, "must be the six digits from the app");
const recoveryCode = z.string().trim().min(8).max(32);

/** Exactly one of a code from the app or a recovery code. */
const oneSecondFactor = (v: { code?: string | undefined; recoveryCode?: string | undefined }) => (v.code === undefined) !== (v.recoveryCode === undefined);
const oneMessage = "send either code or recoveryCode";

export const verifyTwoFactorBody = z
  .object({ challengeId: z.string().min(20).max(100), code: totpCode.optional(), recoveryCode: recoveryCode.optional() })
  .refine(oneSecondFactor, oneMessage);

export const enableTwoFactorBody = z.object({ code: totpCode });

export const disableTwoFactorBody = z
  .object({ password: z.string().min(1).max(256), code: totpCode.optional(), recoveryCode: recoveryCode.optional() })
  .refine(oneSecondFactor, oneMessage);

export const changePasswordBody = z.object({
  oldPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});
