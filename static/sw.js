// Tanpa handler fetch atau cache. Semua media harus melalui autentikasi server.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
