// Shows the notifications of delivery.js on phones, and opens the page again when one is tapped.
// Nothing is kept or fetched here: the app always comes fresh from the server.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// From the shop's server (src/web/push.js), also while the app is closed.
self.addEventListener("push", (event) => {
  const m = event.data?.json() || {};
  event.waitUntil(
    self.registration.showNotification(m.title || "Khosa Traders", {
      body: m.body,
      tag: m.tag,
      icon: "../assets/brand/kt-logo.png",
      vibrate: [300, 150, 300],
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((pages) => (pages[0] ? pages[0].focus() : self.clients.openWindow("index.html"))),
  );
});
