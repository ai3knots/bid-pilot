import type { Response } from "express";
import { UnauthenticatedError } from "../errors/appError.js";

export interface AuthContext {
  userId: number;
  sessionId: string;
}

export function setAuth(res: Response, auth: AuthContext): void {
  res.locals["auth"] = auth;
}

/** The logged-in user of this request. Throws if the route was mounted without the auth middleware. */
export function getAuth(res: Response): AuthContext {
  const auth = res.locals["auth"] as AuthContext | undefined;
  if (!auth) throw new UnauthenticatedError();
  return auth;
}
