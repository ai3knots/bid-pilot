import { useCallback, useRef, useState } from "react";
import { ApiError } from "@/api/client";
import { toaster } from "@/components/ui/toaster";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/**
 * A list that saves itself. `commit` applies a change to the list as it was last saved and saves the result; commits run one after
 * another, each starting from what the one before left, so quick edits to several fields never overwrite each other. After a failed
 * save the list is read again, so what is shown is what the server holds, and `epoch` changes so inputs holding a typed value reset.
 */
export function useSaveQueue<R>({ normalize, save, reload }: { normalize: (list: R[]) => R[]; save: (next: R[], before: R[]) => Promise<void>; reload: () => Promise<R[]> }) {
  const [rules, setRules] = useState<R[]>([]);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [epoch, setEpoch] = useState(0);
  const current = useRef<R[]>([]);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const inFlight = useRef(0);
  const failed = useRef(false);

  /** Sets the list from outside (after loading it). */
  const reset = useCallback((list: R[]) => {
    current.current = list;
    setRules(list);
  }, []);

  const commit = (mutate: (list: R[]) => R[], message?: string): Promise<unknown> => {
    inFlight.current += 1;
    setStatus("saving");
    chain.current = chain.current.then(async () => {
      const before = current.current;
      const next = normalize(mutate(before));
      try {
        await save(next, before);
        current.current = next;
        setRules(next);
        if (message) toaster.create({ title: message, type: "success" });
      } catch (e) {
        failed.current = true;
        toaster.create({ title: e instanceof ApiError ? e.message : "Save failed", type: "error" });
        try {
          reset(await reload()); // show what the server really holds after a half-finished save
        } catch {
          /* keep what is shown */
        }
        setEpoch((n) => n + 1);
      } finally {
        inFlight.current -= 1;
        if (inFlight.current === 0) {
          setStatus(failed.current ? "error" : "saved");
          failed.current = false;
        }
      }
    });
    return chain.current;
  };

  return { rules, reset, commit, status, epoch };
}
