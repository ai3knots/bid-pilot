import { z } from "zod";

export const loginBody = z.object({
  email: z.string().trim().min(3).max(254),
  // Length limits stop absurd inputs reaching the hasher; the password policy itself applies only when one is set.
  password: z.string().min(1).max(256),
});

export const changePasswordBody = z.object({
  oldPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});
