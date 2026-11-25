import { useEffect, useRef } from "react";
import { API_BASE } from "@/api/client";

export interface LiveEvent {
  type: string;
  data: unknown;
}

/** Opens the session-cookie SSE stream for one account and calls `onEvent` for each message. */
export function useEvents(accountId: number | null, onEvent: (event: LiveEvent) => void): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (accountId == null) return;
    const url = `${API_BASE}/events?accountId=${accountId}`;
    const es = new EventSource(url, { withCredentials: true });
    const forward = (type: string) => (e: MessageEvent) => {
      let data: unknown = e.data;
      try {
        data = JSON.parse(String(e.data)) as unknown;
      } catch {
        /* keep raw */
      }
      handler.current({ type, data });
    };
    es.addEventListener("project.matched", forward("project.matched"));
    es.addEventListener("bid.result", forward("bid.result"));
    es.onmessage = forward("message");
    return () => es.close();
  }, [accountId]);
}
