'use strict';
importScripts('./link.js');

const scope = new URL(self.registration.scope);
const assets = new Map([
  ['tabler.min.css', 'text/css'], ['tabler-icons.min.css', 'text/css'],
  ['fonts/tabler-icons.woff2', 'font/woff2']
]);
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  const url = event.source && new URL(event.source.url);
  if (!url || url.origin !== scope.origin || ![scope.pathname, scope.pathname + 'index.html'].includes(url.pathname)) return;
  const port = event.ports[0];
  const path = event.data?.path;
  if (!port || typeof path !== 'string' || path.length > 4096 || !/^\/(?!\/)/.test(path) || /[\\#\u0000-\u001f]/.test(path)) return;
  event.waitUntil((async () => {
    try {
      const reply = await LuchiLink.read(path);
      if (reply.type.split(';')[0] !== 'text/html') throw Error('type');
      port.postMessage(reply, [reply.body]);
    } catch {
      port.postMessage({error: true});
    }
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const prefix = scope.pathname + 'visual/';
  if (url.origin !== scope.origin || !url.pathname.startsWith(prefix)) return;
  const name = url.pathname.slice(prefix.length);
  const type = assets.get(name);
  event.respondWith((async () => {
    if (!type || event.request.method !== 'GET') return new Response(null, {status: 404});
    try {
      const reply = await LuchiLink.read('/assets/' + name + url.search);
      if (reply.status !== 200 || reply.type.split(';')[0] !== type) throw Error('asset');
      return new Response(reply.body, {headers: {'Content-Type': type, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'}});
    } catch { return new Response(null, {status: 503}); }
  })());
});
