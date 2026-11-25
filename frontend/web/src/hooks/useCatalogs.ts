import { useEffect, useState } from "react";
import { api } from "@/api/client";

export interface Catalogs {
  countries: { code: string; name: string; activity?: "most" | "moderate" | "least" }[];
  languages: { code: string; name: string }[];
  currencies: { code: string; name: string }[];
  wildcards: { syntax: string; items: { key: string; label: string; token: string; basic: boolean; ai: boolean }[] };
}

let cache: Catalogs | null = null;

function catalogsUsable(c: Catalogs | null): c is Catalogs {
  // Reject stale caches from before country activity tiers existed (all rows would land in "Least active").
  return !!c && (c.countries?.length ?? 0) > 0 && c.countries.some((x) => x.activity === "most" || x.activity === "moderate");
}

export function useCatalogs() {
  const [data, setData] = useState<Catalogs | null>(catalogsUsable(cache) ? cache : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (catalogsUsable(cache)) {
      setData(cache);
      return;
    }
    cache = null;
    void api<Catalogs>("/meta/catalogs")
      .then((r) => {
        cache = r.data;
        setData(r.data);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return { catalogs: data, error };
}
