// Shows lineup reminders and trade offers, even when the app is closed. Nothing is cached here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* Browsers require something to be shown for every push. */ }
  event.waitUntil(
    self.registration.showNotification(message.title || "Fantasy NASCAR", {
      body: message.body || "Open the app to see what's new.",
      icon: "/icon-192.png",
      tag: message.tag,
      // The last reminder replaces the first one, and should still buzz.
      renotify: Boolean(message.tag),
      data: { url: message.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin);
  // Only ever open this site.
  const target = url.origin === self.location.origin ? url.href : self.location.origin;
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window" });
    if (!open) return self.clients.openWindow(target);
    await open.focus();
    return open.navigate(target).catch(() => self.clients.openWindow(target));
  })());
});
