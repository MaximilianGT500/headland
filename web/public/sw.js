self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  const { title = 'Headland', text = '', to = '/', tag, icon = '/icon-192.png' } = event.data?.json() ?? {}
  event.waitUntil(self.registration.showNotification(title, { body: text, tag, renotify: Boolean(tag), icon, data: { to } }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const wanted = new URL(event.notification.data?.to ?? '/', self.location.origin)
  const to = wanted.origin === self.location.origin ? wanted.href : `${self.location.origin}/`
  const open = async () => {
    const pages = await self.clients.matchAll({ type: 'window' })
    const page = pages.find(({ url }) => url === to) ?? pages[0]
    if (!page) return self.clients.openWindow(to)
    await page.focus()
    return page.url === to ? page : page.navigate(to)
  }
  event.waitUntil(open())
})
