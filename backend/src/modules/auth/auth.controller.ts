import { stringifySetCookie } from "cookie";
import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import type { AuthService, SignedIn } from "./auth.service.js";
import { readSessionId } from "./auth.middleware.js";
import { SESSION_COOKIE } from "./auth.types.js";

export interface CookieSettings {
  secure: boolean;
  maxAgeSeconds: number;
  /** The cookie's life when "remember me" was ticked. */
  rememberMaxAgeSeconds: number;
}

export class AuthController {
  constructor(
    private readonly service: AuthService,
    private readonly cookies: CookieSettings,
  ) {}

  /** Answers with the user and a session cookie, or, when two-factor sign-in is on, with a challenge and no cookie yet. */
  login = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { email: string; password: string; rememberMe: boolean }>(res);
    const result = await this.service.login(body.email, body.password, req.ip ?? "unknown", body.rememberMe);
    if (result.twoFactorRequired) {
      sendData(res, { twoFactorRequired: true, challengeId: result.challengeId });
      return;
    }
    this.startSession(res, result);
  };

  /** Finishes a sign-in that was waiting for a code. */
  verifyTwoFactor = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { challengeId: string; code?: string; recoveryCode?: string }>(res);
    this.startSession(res, await this.service.verifyTwoFactor(body.challengeId, { code: body.code, recoveryCode: body.recoveryCode }, req.ip ?? "unknown"));
  };

  setupTwoFactor = async (_req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    sendData(res, await this.service.setupTwoFactor(getAuth(res).userId));
  };

  enableTwoFactor = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuth(res);
    const { body } = getValid<unknown, unknown, { code: string }>(res);
    res.setHeader("Cache-Control", "no-store");
    sendData(res, await this.service.enableTwoFactor(auth.userId, auth.sessionId, body.code));
  };

  disableTwoFactor = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuth(res);
    const { body } = getValid<unknown, unknown, { password: string; code?: string; recoveryCode?: string }>(res);
    await this.service.disableTwoFactor(auth.userId, auth.sessionId, body.password, { code: body.code, recoveryCode: body.recoveryCode });
    sendData(res, { disabled: true });
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    const sessionId = readSessionId(req.header("cookie"));
    if (sessionId) await this.service.logout(sessionId);
    res.setHeader("Set-Cookie", this.cookie("", 0));
    sendData(res, { loggedOut: true });
  };

  me = async (_req: Request, res: Response): Promise<void> => {
    sendData(res, { user: await this.service.me(getAuth(res).userId) });
  };

  changePassword = async (_req: Request, res: Response): Promise<void> => {
    const auth = getAuth(res);
    const { body } = getValid<unknown, unknown, { oldPassword: string; newPassword: string }>(res);
    await this.service.changePassword(auth.userId, auth.sessionId, body.oldPassword, body.newPassword);
    sendData(res, { changed: true });
  };

  private startSession(res: Response, signedIn: SignedIn): void {
    res.setHeader("Set-Cookie", this.cookie(signedIn.sessionId, signedIn.rememberMe ? this.cookies.rememberMaxAgeSeconds : this.cookies.maxAgeSeconds));
    sendData(res, { user: signedIn.user });
  }

  /** HttpOnly (no script access), SameSite=Strict (no cross-site sends), Secure in production. */
  private cookie(value: string, maxAge: number): string {
    return stringifySetCookie({ name: SESSION_COOKIE, value, httpOnly: true, sameSite: "strict", secure: this.cookies.secure, path: "/", maxAge });
  }
}
