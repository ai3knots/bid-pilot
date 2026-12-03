// Outgoing email, over SMTP. The rest of BidPilot talks to the `Mailer` port, so tests send nothing.
import { createTransport } from "nodemailer";

export interface MailMessage {
  to: readonly string[];
  subject: string;
  text: string;
}

export interface Mailer {
  /** Resolves once the mail server has accepted the message. Throws MailError otherwise. */
  send(message: MailMessage): Promise<void>;
  /** Connects and signs in without sending anything. Throws MailError when the settings do not work. */
  verify(): Promise<void>;
}

/** Carries the error code only: a mail server's own text can repeat the user name, so it is never passed on. */
export class MailError extends Error {
  constructor(readonly code: string) {
    super(`mail could not be sent (${code})`);
    this.name = "MailError";
  }
}

export interface SmtpOptions {
  host: string;
  port: number;
  username?: string | undefined;
  password?: string | undefined;
  from: string;
}

const codeOf = (err: unknown): string => {
  const e = err as { code?: unknown; responseCode?: unknown };
  const code = typeof e?.code === "string" ? e.code : "SMTP";
  return typeof e?.responseCode === "number" ? `${code} ${e.responseCode}` : code;
};

export class SmtpMailer implements Mailer {
  readonly #transport: ReturnType<typeof createTransport>;
  readonly #from: string;

  constructor(options: SmtpOptions) {
    const implicitTls = options.port === 465;
    this.#from = options.from;
    this.#transport = createTransport({
      host: options.host,
      port: options.port,
      secure: implicitTls,
      // On any other port the connection must be upgraded with STARTTLS before the password is sent.
      requireTLS: !implicitTls,
      ...(options.username && options.password ? { auth: { user: options.username, pass: options.password } } : {}),
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
  }

  async send(message: MailMessage): Promise<void> {
    try {
      await this.#transport.sendMail({ from: this.#from, to: [...message.to], subject: message.subject, text: message.text });
    } catch (err) {
      throw new MailError(codeOf(err));
    }
  }

  async verify(): Promise<void> {
    try {
      await this.#transport.verify();
    } catch (err) {
      throw new MailError(codeOf(err));
    }
  }
}
