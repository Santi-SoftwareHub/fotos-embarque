// Deixa o aplicativo abrir sem internet. Com internet, pega sempre a versao mais nova.
importScripts('envio.js');
const CACHE = 'fotos-embarque';
const ARQUIVOS = ['./', 'app.js', 'envio.js', 'qr.js', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // so os arquivos do proprio aplicativo; os envios para a ponte passam direto
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(5000) });
      if (r.ok) await c.put(e.request, r.clone());
      return r;
    } catch (x) {
      const g = await c.match(e.request, { ignoreSearch: true });
      if (g) return g;
      throw x;
    }
  })());
});
// Envio em segundo plano: o celular chama aqui quando ha internet, mesmo com o aplicativo fechado.
// Se a tela estiver enviando, espera a vez; se sobrar foto, o erro faz o celular tentar de novo mais tarde.
self.addEventListener('sync', e => {
  if (e.tag !== 'fotos') return;
  e.waitUntil(navigator.locks.request('envio', enviarTodas).then(async () => {
    if ((await fila()).length) throw new Error('ainda ha fotos para enviar');
  }));
});
