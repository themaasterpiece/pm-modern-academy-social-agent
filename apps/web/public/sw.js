/* PM Modern Academy approvals: shows push alerts and opens the approval screen when one is tapped.
   No fetch handler: the app is always loaded fresh from the server. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "PM Modern Academy", body: event.data ? event.data.text() : "" }; }
  const title = d.title || "PM Modern Academy";
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    image: d.image,
    tag: d.tag,
    renotify: true,
    data: { url: d.url || "/m" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/m";
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (/^\/([a-z0-9-]+\/)?m$/.test(new URL(c.url).pathname)) { await c.focus(); return c.navigate(url); }
    }
    return self.clients.openWindow(url);
  })());
});
