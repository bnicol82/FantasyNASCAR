"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

const FORMATS = {
  full: { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" },
  date: { month: "short", day: "numeric" },
  day: { weekday: "short", month: "short", day: "numeric" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const noop = () => () => {};
/** False during server render and hydration, true after. */
export const useMounted = () => useSyncExternalStore(noop, () => true, () => false);

/** Eastern time in the server's HTML, then the visitor's own time zone. */
export function LocalTime({ at, format = "full" }: { at: string; format?: keyof typeof FORMATS }) {
  const mounted = useMounted();
  const text = new Intl.DateTimeFormat("en-US", { ...FORMATS[format], timeZone: mounted ? undefined : "America/New_York" }).format(new Date(at));
  return <time dateTime={at}>{text}</time>;
}

/** A race's start. Until NASCAR sets the time there's only a date, which has to stay on the track's calendar. */
export function RaceTime({ at, tbd }: { at: string; tbd: boolean }) {
  if (!tbd) return <LocalTime at={at} />;
  const day = new Intl.DateTimeFormat("en-US", { ...FORMATS.day, timeZone: "America/New_York" }).format(new Date(at));
  return <><time dateTime={at.slice(0, 10)}>{day}</time>, time to be announced</>;
}

export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function Countdown({ to, done = "now" }: { to: string; done?: string }) {
  const mounted = useMounted();
  const now = useNow();
  if (!mounted) return <span>…</span>;
  const left = new Date(to).getTime() - now;
  return <span className="tabular-nums">{left > 0 ? countdown(left) : done}</span>;
}
