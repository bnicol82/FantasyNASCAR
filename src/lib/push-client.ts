import { removePushAction, savePushAction } from "@/app/actions";

export type PushState = "off" | "on" | "blocked" | "install" | "unsupported";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** iPads say they're Macs, but no Mac has a touch screen. */
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

const toBytes = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sameKey = (stored: ArrayBuffer | null, publicKey: string) => {
  const [a, b] = [new Uint8Array(stored ?? []), toBytes(publicKey)];
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

const current = async () => (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? null;

async function save(sub: PushSubscription) {
  const { endpoint, keys } = sub.toJSON();
  const saved = await savePushAction({ endpoint: endpoint!, keys: { p256dh: keys!.p256dh!, auth: keys!.auth! } });
  if (!saved.ok) throw new Error(saved.error);
}

async function subscribe(publicKey: string) {
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  await save(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) }));
}

/** Where this device stands. Also repairs a subscription the server has lost or that was made with an old key. */
export async function checkPush(publicKey: string): Promise<PushState> {
  // iPhones only allow it for apps on the Home Screen, and hide it everywhere else.
  if (!supported()) return isApple() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const sub = await current();
  if (!sub || Notification.permission !== "granted") return "off";
  if (sameKey(sub.options.applicationServerKey, publicKey)) await save(sub);
  else { await sub.unsubscribe(); await subscribe(publicKey); }
  return "on";
}

/** Has to be called from a tap, or browsers won't ask for permission. */
export async function turnOnPush(publicKey: string): Promise<PushState> {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "blocked" : "off";
  await subscribe(publicKey);
  return "on";
}

/** Also runs when someone signs out, so the next person on this device doesn't get their reminders. */
export async function turnOffPush(): Promise<void> {
  if (!supported()) return;
  const sub = await current();
  if (!sub) return;
  await removePushAction(sub.endpoint);
  await sub.unsubscribe();
}
