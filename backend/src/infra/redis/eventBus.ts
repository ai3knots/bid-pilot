import type { Redis } from "ioredis";
import type { Logger } from "../logging/logger.js";

type Handler = (event: unknown) => void;

/**
 * A small publish and subscribe channel over Redis, so a process that notices something (the poller finds a match, the
 * bid worker places a bid) can tell the API process that holds the user's open pages. Events are not stored: a page that
 * was closed or disconnected misses them and reloads the feed when it reconnects.
 *
 * Publishing uses the shared connection. Subscribing needs a connection of its own (a Redis subscriber can do nothing
 * else), created on first use and shared by every subscription in the process.
 */
export class EventBus {
  private subscriber: Redis | undefined;
  private readonly handlers = new Map<string, Set<Handler>>();

  constructor(
    private readonly redis: Redis,
    private readonly logger: Logger,
    private readonly prefix = "bp:events:",
  ) {}

  async publish(channel: string, event: object): Promise<void> {
    await this.redis.publish(this.prefix + channel, JSON.stringify(event));
  }

  /** Calls `handler` for every event on the channel until the returned function is called. */
  async subscribe(channel: string, handler: Handler): Promise<() => Promise<void>> {
    const key = this.prefix + channel;
    const sub = this.connection();
    let set = this.handlers.get(key);
    if (!set) {
      set = new Set();
      this.handlers.set(key, set);
      await sub.subscribe(key);
    }
    set.add(handler);
    return async () => {
      const current = this.handlers.get(key);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(key);
        await sub.unsubscribe(key).catch(() => undefined);
      }
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await this.subscriber?.quit().catch(() => undefined);
  }

  private connection(): Redis {
    if (this.subscriber) return this.subscriber;
    const sub = this.redis.duplicate();
    sub.on("error", (err: Error) => this.logger.warn({ err: { message: err.message } }, "event bus connection error"));
    sub.on("message", (key: string, message: string) => {
      let event: unknown;
      try {
        event = JSON.parse(message);
      } catch {
        return; // not ours: ignore rather than crash a subscriber on bad data
      }
      for (const handler of this.handlers.get(key) ?? []) {
        try {
          handler(event);
        } catch (err) {
          this.logger.warn({ err: { message: (err as Error).message } }, "an event handler threw");
        }
      }
    });
    this.subscriber = sub;
    return sub;
  }
}
