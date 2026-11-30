import { Agent, fetch as undiciFetch } from "undici";

/**
 * How BidPilot talks to Freelancer over the network.
 *
 * Node's built-in fetch closes an idle connection after about 4 seconds, and the poller calls every 10 to 30 seconds, so
 * nearly every call opened a new TCP and TLS connection. From the production server that handshake is the slow, lossy part
 * (measured 2026-11-30: TCP connect 0.2 s, TLS 1 to 10 s, one in three attempts timing out at the default 10 s, while other
 * hosts answered in 20 ms). This agent keeps connections open for a minute so most calls reuse one, and allows the handshake
 * 15 seconds instead of 10 before giving up.
 */
export const FREELANCER_CONNECT_TIMEOUT_MS = 15_000;
export const FREELANCER_KEEP_ALIVE_MS = 60_000;

let agent: Agent | undefined;

function sharedAgent(): Agent {
  agent ??= new Agent({
    connect: { timeout: FREELANCER_CONNECT_TIMEOUT_MS },
    keepAliveTimeout: FREELANCER_KEEP_ALIVE_MS,
    keepAliveMaxTimeout: FREELANCER_KEEP_ALIVE_MS * 2,
  });
  return agent;
}

/** A `fetch` that goes through the shared keep-alive agent. The reader and the bid gateway both default to it. */
export const freelancerFetch: typeof fetch = (input, init) =>
  undiciFetch(input, { ...init, dispatcher: sharedAgent() });

/** Closes the shared connections (tests and shutdown). A later call opens a new agent. */
export async function closeFreelancerConnections(): Promise<void> {
  const a = agent;
  agent = undefined;
  await a?.close();
}
