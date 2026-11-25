import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { API_BASE } from "@/api/client";
import type { MatchedProjectNotification } from "@/api/types";

export interface LiveEvent {
  type: string;
  data: unknown;
}

export interface NotificationItem {
  key: string;
  accountId: number;
  project: MatchedProjectNotification;
}

interface EventsState {
  sseStatus: "idle" | "open" | "error";
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  notifications: NotificationItem[];
  dismissNotification: (key: string) => void;
  subscribe: (fn: (event: LiveEvent) => void) => () => void;
}

const EventsContext = createContext<EventsState | null>(null);
const SOUND_KEY = "bp_notif_sound";
const MAX_CARDS = 4;

/** Synthesize a crisp two-tone chime via Web Audio API so notifications work without bundled audio assets. */
function playChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };
    playTone(587.33, now, 0.14);
    playTone(880, now + 0.11, 0.22);
    window.setTimeout(() => void ctx.close().catch(() => undefined), 500);
  } catch {
    /* Browser autoplay policy may block before user gesture; ignore silently. */
  }
}

export function EventsProvider({ accountId, children }: { accountId: number | null; children: ReactNode }) {
  const [sseStatus, setSseStatus] = useState<"idle" | "open" | "error">("idle");
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => localStorage.getItem(SOUND_KEY) !== "off");
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const listenersRef = useRef<Set<(ev: LiveEvent) => void>>(new Set());
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundEnabledState(enabled);
    localStorage.setItem(SOUND_KEY, enabled ? "on" : "off");
  }, []);

  const dismissNotification = useCallback((key: string) => {
    setNotifications((prev) => prev.filter((n) => n.key !== key));
  }, []);

  const subscribe = useCallback((fn: (event: LiveEvent) => void) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  useEffect(() => {
    if (accountId == null) {
      setSseStatus("idle");
      return;
    }
    const url = `${API_BASE}/events?accountId=${accountId}`;
    const es = new EventSource(url, { withCredentials: true });
    const emit = (type: string, data: unknown) => {
      const ev: LiveEvent = { type, data };
      for (const fn of listenersRef.current) fn(ev);
    };
    const forward = (type: string) => (e: MessageEvent) => {
      let data: unknown = e.data;
      try {
        data = JSON.parse(String(e.data)) as unknown;
      } catch {
        /* keep raw */
      }
      if (type === "project.matched" && data && typeof data === "object" && "project" in data) {
        const payload = data as { accountId?: number; project: MatchedProjectNotification };
        if (payload.project?.id) {
          const itemKey = `${payload.accountId ?? accountId}-${payload.project.id}-${Date.now()}`;
          setNotifications((prev) => [
            { key: itemKey, accountId: payload.accountId ?? accountId, project: payload.project },
            ...prev.filter((n) => n.project.id !== payload.project.id),
          ].slice(0, MAX_CARDS));
          if (soundRef.current) playChime();
        }
      }
      emit(type, data);
    };
    es.onopen = () => {
      setSseStatus("open");
      emit("sse.open", null);
    };
    es.onerror = () => {
      setSseStatus("error");
      emit("sse.error", null);
    };
    es.addEventListener("project.matched", forward("project.matched"));
    es.addEventListener("project.updated", forward("project.updated"));
    es.addEventListener("bid.result", forward("bid.result"));
    es.onmessage = forward("message");
    return () => {
      es.close();
      setSseStatus("idle");
    };
  }, [accountId]);

  const value = useMemo(
    () => ({ sseStatus, soundEnabled, setSoundEnabled, notifications, dismissNotification, subscribe }),
    [sseStatus, soundEnabled, setSoundEnabled, notifications, dismissNotification, subscribe],
  );

  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>;
}

export function useLiveEvents(): EventsState {
  const ctx = useContext(EventsContext);
  if (!ctx) throw new Error("useLiveEvents must be used within EventsProvider");
  return ctx;
}
