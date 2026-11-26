import type { Me } from "@calendarbridge/shared";
import { useEffect, useState } from "react";
import { api } from "./api";

// The signed-in user (display name and role), fetched once per page load and shared.
let cached: Promise<Me> | null = null;
const listeners = new Set<(m: Me) => void>();

export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    cached ??= api<Me>("/me");
    cached.then(setMe).catch(() => {
      cached = null;
    });
    listeners.add(setMe);
    return () => {
      listeners.delete(setMe);
    };
  }, []);
  return me;
}

export async function saveDisplayName(displayName: string): Promise<void> {
  const next = await api<Me>("/me", { method: "PATCH", json: { displayName } });
  cached = Promise.resolve(next);
  for (const l of listeners) l(next);
}
