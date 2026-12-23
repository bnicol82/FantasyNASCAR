"use client";

import { useMounted } from "@/components/time";

/** The server doesn't know the visitor's time zone, so it uses Eastern until the page is running. */
const zone = (mounted: boolean) => (mounted ? undefined : "America/New_York");

/** The day a message was sent, for telling days apart. */
export const dayOf = (at: string, mounted: boolean) => new Intl.DateTimeFormat("en-US", { dateStyle: "short", timeZone: zone(mounted) }).format(new Date(at));

export function Clock({ at }: { at: string }) {
  const text = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone(useMounted()) }).format(new Date(at));
  return <time dateTime={at}>{text}</time>;
}

/** "Today", "Yesterday", "Tuesday", then the date. */
export function DayName({ at }: { at: string }) {
  const mounted = useMounted();
  const date = new Date(at);
  if (mounted) {
    const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const ago = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
    if (ago === 0) return "Today";
    if (ago === 1) return "Yesterday";
    if (ago > 1 && ago < 7) return date.toLocaleDateString("en-US", { weekday: "long" });
  }
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: zone(mounted) }).format(date);
}

/** Short enough for a list: the time today, then the day, then the date. */
export function Ago({ at }: { at: string }) {
  const mounted = useMounted();
  const date = new Date(at);
  const now = new Date();
  if (mounted && dayOf(at, true) === dayOf(now.toISOString(), true)) return <Clock at={at} />;
  const recent = mounted && now.getTime() - date.getTime() < 6 * 86_400_000;
  const text = new Intl.DateTimeFormat("en-US", { ...(recent ? { weekday: "short" } : { month: "short", day: "numeric" }), timeZone: zone(mounted) }).format(date);
  return <time dateTime={at}>{text}</time>;
}
