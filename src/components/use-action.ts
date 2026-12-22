"use client";

import { useState, useTransition } from "react";
import type { Result } from "@/app/actions";

/** Runs a server action, tracking whether it's in flight and what went wrong. */
export function useAction() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T,>(work: () => Promise<Result<T>>, onDone?: (data: T) => void, onRefused?: () => void) => {
    setError(null);
    start(async () => {
      try {
        const r = await work();
        if (r.ok) onDone?.(r.data);
        else {
          setError(r.error);
          onRefused?.();
        }
      } catch {
        setError("Couldn't reach the server. Check your connection and try again.");
      }
    });
  };
  return { pending, error, setError, run };
}
