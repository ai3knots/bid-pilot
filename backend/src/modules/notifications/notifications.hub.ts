import type { Response } from "express";
import { RateLimitedError } from "../../shared/errors/appError.js";
import type { NotificationEvent, NotificationService } from "./notifications.service.js";

const HEARTBEAT_MS = 25_000;
/** A page can hold a few tabs open; more than this is a runaway client, and each stream costs a socket. */
export const MAX_STREAMS_PER_USER = 5;
/** A client that cannot keep up is dropped rather than allowed to grow server memory. */
const MAX_BUFFERED_BYTES = 1_000_000;

interface Stream {
  userId: number;
  close: () => void;
}

/**
 * Server-sent events (PRD FR-132): one long-lived HTTP response per open page, fed from the event bus. It sends a
 * heartbeat comment so proxies and browsers do not time the connection out, caps streams per user, and ends every stream
 * when the process starts shutting down so the HTTP server can close.
 *
 * Order matters: the subscription is made before the response starts, so a failure is an ordinary JSON error; events
 * that arrive while the response is being set up are held and delivered right after `ready`, so none is lost between
 * "ready" and "listening". A stream counts against the cap from the moment it is accepted.
 */
export class SseHub {
  private readonly streams = new Set<Stream>();
  private nextId = 1;

  constructor(
    private readonly notifications: NotificationService,
    private readonly heartbeatMs = HEARTBEAT_MS,
  ) {}

  get open(): number {
    return this.streams.size;
  }

  async connect(userId: number, res: Response, only?: { accountId?: number | undefined }): Promise<void> {
    if ([...this.streams].filter((s) => s.userId === userId).length >= MAX_STREAMS_PER_USER) {
      throw new RateLimitedError(`Too many open notification streams (the limit is ${MAX_STREAMS_PER_USER}). Close another tab.`, 5);
    }

    let unsubscribe: (() => Promise<void>) | undefined;
    let heartbeat: NodeJS.Timeout | undefined = undefined; // started once the response is open
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      this.streams.delete(stream);
      if (unsubscribe) void unsubscribe();
      if (!res.writableEnded) res.end();
    };
    const stream: Stream = { userId, close };
    this.streams.add(stream); // counted from now, so concurrent connects cannot slip past the cap

    const held: NotificationEvent[] = [];
    let live = false;
    const deliver = (event: NotificationEvent) => {
      // The person was signed out or disabled: end the stream without sending anything.
      if (event.type === "session.ended") return close();
      if (only?.accountId !== undefined && event.accountId !== only.accountId) return;
      if (res.writableLength > MAX_BUFFERED_BYTES) return close();
      this.send(res, event.type, event);
    };

    try {
      unsubscribe = await this.notifications.subscribe(userId, (event) => (live ? deliver(event) : held.push(event)));
    } catch (err) {
      this.streams.delete(stream);
      throw err; // nothing has been written yet, so this becomes an ordinary JSON error
    }
    if (closed) return void unsubscribe(); // the process began shutting down while we were subscribing

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no", // tell nginx-style proxies not to buffer the stream
    });
    res.socket?.setNoDelay(true);
    res.write("retry: 5000\n\n"); // how long a browser waits before reconnecting
    this.send(res, "ready", { connected: true, heartbeatSeconds: this.heartbeatMs / 1000 });
    live = true;
    for (const event of held.splice(0)) deliver(event);

    heartbeat = setInterval(() => res.write(": heartbeat\n\n"), this.heartbeatMs);
    // The response's 'close' fires when the connection goes away or the response is finished: exactly when to release the stream.
    res.on("close", close);
    res.on("error", close);
  }

  /** Ends every stream. Called when the process begins shutting down. */
  closeAll(): void {
    for (const stream of [...this.streams]) stream.close();
  }

  private send(res: Response, event: string, data: unknown): void {
    res.write(`id: ${this.nextId++}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
