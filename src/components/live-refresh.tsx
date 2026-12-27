"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Keeps a server-rendered page current during a race. Posting to the live endpoint first is what brings in new laps from NASCAR. */
export function LiveRefresh({ url, everyMs = 15_000 }: { url: string; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!document.hidden) {
        await fetch(url, { method: "POST" }).catch(() => null);
        if (!stopped) router.refresh();
      }
      if (!stopped) timer = setTimeout(tick, everyMs);
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [url, everyMs, router]);
  return null;
}
