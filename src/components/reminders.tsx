"use client";

import { Bell, BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { testPushAction } from "@/app/actions";
import { checkPush, turnOffPush, turnOnPush, type PushState } from "@/lib/push-client";

const TEXT: Record<PushState, string> = {
  off: "Get a notification on this device if your lineup isn't ready, a day before it locks and again in the last few hours. You'll hear about trade offers and chat mentions too.",
  on: "This device will let you know if a lineup isn't ready before it locks, or when someone offers you a trade or mentions you in a chat.",
  blocked: "Notifications are blocked for this site. Allow them in your browser's or phone's settings, then reload this page.",
  install: "On iPhone and iPad, reminders work once the app is on your Home Screen. Tap Share, then Add to Home Screen, and open it from there.",
  unsupported: "This browser can't show notifications. Open the site in Chrome, Edge, Firefox or Safari to get them.",
};

export function Reminders({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState(false);
  useEffect(() => {
    let gone = false;
    checkPush(publicKey).catch((): PushState => "off").then((s) => { if (!gone) setState(s); });
    return () => { gone = true; };
  }, [publicKey]);

  const act = async (work: () => Promise<void>, failed: string) => {
    setBusy(true); setError(null); setTested(false);
    try { await work(); } catch { setError(failed); }
    setBusy(false);
  };
  const turnOn = () => act(async () => setState(await turnOnPush(publicKey)), "Reminders couldn't be turned on. Try again in a moment.");
  const turnOff = () => act(async () => { await turnOffPush(); setState("off"); }, "Reminders couldn't be turned off. Try again in a moment.");
  const test = () => act(async () => { const r = await testPushAction(); if (r.ok) setTested(true); else setError(r.error); }, "The test couldn't be sent. Try again in a moment.");

  // Nothing to say until we know what this device can do.
  if (!state) return null;
  const Icon = state === "on" ? BellRing : Bell;
  return (
    <section className="panel mt-8 flex flex-wrap items-center justify-between gap-4 p-5" aria-labelledby="reminders">
      <div className="min-w-0 flex-1 basis-72">
        <h2 id="reminders" className="display flex items-center gap-2 text-2xl uppercase"><Icon className="size-5" aria-hidden />{state === "on" ? "Reminders are on" : "Lineup reminders"}</h2>
        <p className="mt-1 max-w-xl text-muted">{TEXT[state]}</p>
        <div aria-live="polite">
          {tested && <p className="mt-2 font-semibold text-go">Sent. It should show up in a few seconds.</p>}
          {error && <p className="mt-2 font-semibold text-stop">{error}</p>}
        </div>
      </div>
      {state === "off" && <button type="button" className="btn btn-primary" disabled={busy} onClick={turnOn}>{busy ? "Turning on…" : "Turn on reminders"}</button>}
      {state === "on" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={test}>Send a test</button>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={turnOff}>Turn off</button>
        </div>
      )}
    </section>
  );
}
