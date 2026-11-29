/* Device-bound keys and the authenticated transport for the mobile dashboard. */
(() => {
  'use strict';
  const text = new TextEncoder();
  const json = new TextDecoder('utf-8', {fatal: true});
  const tag = 'luchi-web-v1:';
  const gateway = 'https://luchi-5-175-188-229.sslip.io';
  let database;

  function decode(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value)) throw Error('encoding');
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }

  function encode(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function db() {
    if (!database) database = new Promise((resolve, reject) => {
      const req = indexedDB.open('luchi-web-v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('access');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return database;
  }

  async function keyRecord(mode, operation) {
    const database = await db();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('access', mode);
      const req = operation(tx.objectStore('access'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error || Error('storage'));
    });
  }

  async function saveKeys(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw Error('key length');
    let master;
    try {
      master = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
    } finally {
      bytes.fill(0);
    }
    const derive = (side, usage) => crypto.subtle.deriveKey(
      {name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: text.encode(tag + side)},
      master, {name: 'AES-GCM', length: 256}, false, [usage]
    );
    const [req, res] = await Promise.all([derive('req', 'encrypt'), derive('res', 'decrypt')]);
    await keyRecord('readwrite', store => store.put({req, res}, 'keys'));
  }

  function loadKeys() { return keyRecord('readonly', store => store.get('keys')); }

  function parameters(side, id, iv) {
    return {name: 'AES-GCM', iv, additionalData: text.encode(tag + side + ':' + id)};
  }

  async function exchange(path, keys) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const request = {path, ts: Math.floor(Date.now() / 1000)};
    const ciphertext = await crypto.subtle.encrypt(parameters('req', id, iv), keys.req, text.encode(JSON.stringify(request)));
    const response = await fetch(gateway + '/v1', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id, iv: encode(iv), data: encode(new Uint8Array(ciphertext))}),
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(20000)});
    if (response.status === 401 || response.status === 403) throw Error('device-rejected');
    if (!response.ok) throw Error('gateway');
    const reply = await response.json();
    if (reply.id !== id || typeof reply.data !== 'string' || reply.data.length > 18000000) throw Error('envelope');
    const replyIv = decode(reply.iv);
    if (replyIv.length !== 12) throw Error('iv');
    const opened = await crypto.subtle.decrypt(parameters('res', id, replyIv), keys.res, decode(reply.data));
    const inner = JSON.parse(json.decode(opened));
    if (!Number.isInteger(inner.status) || inner.status < 200 || inner.status > 599 || typeof inner.type !== 'string') {
      throw Error('reply');
    }
    return {status: inner.status, type: inner.type, body: decode(inner.body).buffer};
  }

  async function read(path) {
    const keys = await loadKeys();
    if (!keys) throw Error('unpaired');
    return exchange(path, keys);
  }

  self.LuchiLink = Object.freeze({saveKeys, loadKeys, gateway, read});
})();
