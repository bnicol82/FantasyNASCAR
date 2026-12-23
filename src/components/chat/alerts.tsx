"use client";

import { useEffect, useState } from "react";
import { chatAlertsAction } from "@/app/actions";
import { Sheet } from "@/components/sheet";
import { useAction } from "@/components/use-action";
import type { ChatAlerts } from "@/lib/chat";
import { checkPush, turnOnPush, type PushState } from "@/lib/push-client";

const CHOICES: [ChatAlerts, string, string][] = [
  ["mentions", "Mentions and replies", "When someone @mentions you or everyone, answers you, or writes to you privately."],
  ["all", "Every message", "Everything anyone says in this league, and your private messages."],
  ["off", "Nothing", "The number on the Chat button still shows what's new."],
];
const DEVICE: Partial<Record<PushState, string>> = {
  blocked: "Notifications are blocked for this site. Allow them in your browser's or phone's settings, then reload this page.",
  install: "On iPhone and iPad, notifications work once the app is on your Home Screen. Tap Share, then Add to Home Screen, and open it from there.",
  unsupported: "This browser can't show notifications. Open the site in Chrome, Edge, Firefox or Safari to get them.",
};

export function AlertsSheet({ leagueId, alerts, publicKey, onChange, onClose }: { leagueId: string; alerts: ChatAlerts; publicKey: string; onChange: (alerts: ChatAlerts) => void; onClose: () => void }) {
  const [device, setDevice] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { pending, error, run } = useAction();
  useEffect(() => {
    let gone = false;
    checkPush(publicKey).catch((): PushState => "off").then((s) => { if (!gone) setDevice(s); });
    return () => { gone = true; };
  }, [publicKey]);
  const turnOn = async () => {
    setBusy(true); setFailed(false);
    try { setDevice(await turnOnPush(publicKey)); } catch { setFailed(true); }
    setBusy(false);
  };
  return (
    <Sheet title="Chat notifications" onClose={onClose}>
      <div className="overflow-y-auto p-4">
        <fieldset disabled={pending} className="space-y-2">
          <legend className="mb-2">What should we tell you about in this league?</legend>
          {CHOICES.map(([value, label, detail]) => (
            <label key={value} className={`flex items-start gap-3 rounded-md border p-3 ${alerts === value ? "border-action bg-you" : "border-line hover:bg-inset"}`}>
              <input type="radio" name="alerts" className="mt-0.5 size-5 accent-(--action)" checked={alerts === value} onChange={() => run(() => chatAlertsAction(leagueId, value), () => onChange(value))} />
              <span><strong className="block">{label}</strong><span className="text-sm text-muted">{detail}</span></span>
            </label>
          ))}
        </fieldset>
        {error && <p role="alert" className="mt-3 font-semibold text-stop">{error}</p>}
        {alerts !== "off" && device && device !== "on" && (
          <div className="mt-4 border-t border-line pt-4">
            {device === "off" ? <><p>Notifications are off on this device.</p><button type="button" className="btn btn-primary mt-3" disabled={busy} onClick={() => void turnOn()}>{busy ? "Turning on…" : "Turn on notifications"}</button></> : <p>{DEVICE[device]}</p>}
            {failed && <p role="alert" className="mt-3 font-semibold text-stop">Notifications couldn&apos;t be turned on. Try again in a moment.</p>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
