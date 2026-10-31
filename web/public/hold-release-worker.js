/* global self, setTimeout, URL, fetch */
// Sends a request a moment after its page went away, unless a window on the given path is open by then. A page cannot
// tell a reload from a closed tab while it goes away (pagehide is the same for both), so the answer has to wait for
// what comes next, and only a worker outlives the page. Its scope holds no pages: it never touches any traffic.
const GRACE_MS = 5000

const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const send = async ({ method, url, token, unlessOpen }) => {
  await wait(GRACE_MS)
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (windows.some((client) => new URL(client.url).pathname === unlessOpen)) return
  await fetch(url, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => undefined)
}

self.addEventListener('install', () => {
  void self.skipWaiting()
})

self.addEventListener('message', (event) => {
  event.waitUntil(send(event.data))
})
