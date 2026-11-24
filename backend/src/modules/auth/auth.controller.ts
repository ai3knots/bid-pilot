import { stringifySetCookie } from "cookie";
import type { Request, Response } from "express";
import { getAuth } from "../../shared/http/authContext.js";
import { sendData } from "../../shared/http/envelope.js";
import { getValid } from "../../shared/http/validate.js";
import type { AuthService } from "./auth.service.js";
import { readSessionId } from "./auth.middleware.js";
import { SESSION_COOKIE } from "./auth.types.js";

export interface CookieSettings {
  secure: boolean;
  maxAgeSeconds: number;
}

export class AuthController {
  constructor(
    private readonly service: AuthService,
    private readonly cookies: CookieSettings,
  ) {}

  login = async (req: Request, res: Response): Promise<void> => {
    const { body } = getValid<unknown, unknown, { email: string; password: string }>(res);
    const { sessionId, user } = await this.service.login(body.email, body.password, req.ip ?? "unknown");
    res.setHeader("Set-Cookie", this.cookie(sessionId, this.cookies.maxAgeSeconds));
    sendData(res, { user });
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

  /** HttpOnly (no script access), SameSite=Strict (no cross-site sends), Secure in production. */
  private cookie(value: string, maxAge: number): string {
    return stringifySetCookie({ name: SESSION_COOKIE, value, httpOnly: true, sameSite: "strict", secure: this.cookies.secure, path: "/", maxAge });
  }
}
