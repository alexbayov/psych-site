/* Redeem the one-time link directly with the owner's PC. */
(() => {
  const prefix = 'luchi-web-v1:enroll-';
  const utf8 = new TextEncoder();
  const bytes = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = value => Array.from(value, b => b.toString(16).padStart(2, '0')).join('');
  const b64 = value => btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const device = b64(bytes(32));
  window.redeemLuchiInvite = async (invitation, origin) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(invitation)) throw Error('Неверная ссылка подключения.');
    const raw = decode(invitation);
    const ticket = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)));
    const material = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    raw.fill(0);
    const key = direction => crypto.subtle.deriveKey(
      {name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8.encode(prefix + direction)},
      material, {name: 'AES-GCM', length: 256}, false, [direction === 'req' ? 'encrypt' : 'decrypt']
    );
    const id = hex(bytes(16)), iv = bytes(12);
    const aad = direction => utf8.encode(prefix + direction + ':' + ticket + ':' + id);
    const encrypted = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad('req')},
      await key('req'), utf8.encode(JSON.stringify({device, ts: Math.floor(Date.now()/1000)})));
    const response = await fetch(new URL('/enroll', origin), {
      method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ticket, id, iv: b64(iv), data: b64(encrypted)})
    });
    if (response.status === 403) throw Error('Ссылка уже использована или срок подключения истёк.');
    if (!response.ok) throw Error('Не удалось связаться с домашним ПК. Попробуйте ещё раз.');
    const reply = await response.json();
    if (reply.id !== id) throw Error('Ответ не относится к этому подключению.');
    const result = new Uint8Array(await crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: decode(reply.iv), additionalData: aad('res')}, await key('res'), decode(reply.data)
    ));
    if (result.length !== 32) throw Error('Не удалось проверить ключ устройства.');
    return result;
  };
})();
