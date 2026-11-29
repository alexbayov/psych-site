'use strict';
(() => {
  let invitation = window.luchiInvitation;
  delete window.luchiInvitation;
  const base = new URL('./', location.href);
  const frame = document.getElementById('dashboard');
  const entry = document.getElementById('entry');
  const message = document.getElementById('message');
  const button = document.getElementById('action');
  const routes = new Map();
  let currentPath = '/', generation = 0;

  function notice(text, action, handler) {
    entry.hidden = false;
    frame.hidden = true;
    message.textContent = text;
    button.hidden = !action;
    button.disabled = false;
    button.textContent = action || '';
    button.onclick = handler || null;
  }

  async function request(path) {
    if (typeof path !== 'string' || path.length > 4096 || !/^\/(?!\/)/.test(path) || /[\\#\u0000-\u001f]/.test(path)) {
      throw Error('route');
    }
    const result = await LuchiLink.read(path);
    if (result.type.split(';')[0] !== 'text/html') throw Error('type');
    return result;
  }

  function localRoute(href, relativeTo) {
    try {
      const url = new URL(href, 'https://replica.invalid' + relativeTo);
      if (url.origin === 'https://replica.invalid' && !url.username && !url.password) return url.pathname + url.search;
    } catch {}
    return null;
  }

  function prepare(html, route) {
    // Parsing in an inert template prevents speculative loads of patient-bearing URLs.
    const template = document.createElement('template');
    template.innerHTML = html;
    const tree = template.content;
    for (const el of tree.querySelectorAll('script,iframe,object,embed,base,meta,title,template,source,video,audio,track,animate,animateMotion,animateTransform,set,foreignObject,math,style[media="print"]')) el.remove();
    // Only the bundled stylesheets may load remote resources.
    const unsafeCss = /[\\]|@import|url\s*\(|(?:-webkit-)?image-set\s*\(|@font-face/i;
    for (const el of tree.querySelectorAll('*')) {
      if (el.localName === 'style' && unsafeCss.test(el.textContent)) { el.remove(); continue; }
      if (el.hasAttribute('style') && unsafeCss.test(el.getAttribute('style'))) el.removeAttribute('style');
      const href = el.getAttribute('href');
      const action = el.getAttribute('action');
      const row = /^location\.href=['"](\/(?:patients|chat)\/[A-Za-z0-9_-]+)['"];?$/.exec(el.getAttribute('onclick') || '');
      for (const {name} of Array.from(el.attributes)) {
        if (/^on|^data-luchi-|^(?:src|srcset|srcdoc|target|ping|action|formaction|href|xlink:href|background|poster|data|autofocus)$/i.test(name)) el.removeAttribute(name);
      }
      if (el.localName === 'link') {
        const file = /^\/assets\/(tabler(?:-icons)?\.min\.css)$/.exec(href || '');
        if (file && el.rel === 'stylesheet') el.href = new URL('visual/' + file[1], base).href;
        else el.remove();
      }
      if (el.localName === 'a' && href) {
        if (href.startsWith('#')) {
          el.dataset.luchiAnchor = href.slice(1);
        } else {
          const next = localRoute(href, route);
          if (next) el.dataset.luchiRoute = next;
          else if (/^(?:https:\/\/|tel:)/i.test(href)) el.dataset.luchiExternal = href;
        }
        // A fragment link in srcdoc can resolve against the public entry page.
        el.setAttribute('role', 'link');
        el.tabIndex = 0;
      }
      if (el.localName === 'form') {
        if ((el.getAttribute('method') || 'get').toLowerCase() === 'get') {
          el.dataset.luchiRoute = localRoute(action || '', route) || route;
        }
        el.autocomplete = 'off';
      }
      if (el.localName === 'input') { el.autocomplete = 'off'; el.spellcheck = false; }
      if (row) {
        el.dataset.luchiRoute = row[1];
        el.setAttribute('role', 'link'); el.tabIndex = 0;
      }
    }
    const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline' " + new URL('visual/', base).href +
      '; font-src ' + new URL('visual/fonts/', base).href + "; img-src data:; form-action 'none'; base-uri 'none'; connect-src 'none'; frame-src 'none'";
    return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + policy + '"><style>a[role=link]{cursor:pointer}</style></head><body>' +
      template.innerHTML + '</body></html>';
  }

  function bindFrame(path) {
    const doc = frame.contentDocument;
    doc.addEventListener('click', event => {
      const target = event.target.closest?.('a, tr[data-luchi-route], button[data-bs-toggle="collapse"]');
      if (!target) return;
      event.preventDefault();
      if (target.dataset.bsToggle === 'collapse') {
        const sidebar = doc.getElementById('sidebar');
        if (sidebar) target.setAttribute('aria-expanded', String(sidebar.classList.toggle('show')));
      } else if (target.dataset.luchiRoute) {
        openPage(target.dataset.luchiRoute);
      } else if (target.dataset.luchiAnchor) {
        doc.getElementById(target.dataset.luchiAnchor)?.scrollIntoView();
      } else if (target.dataset.luchiExternal) {
        window.open(target.dataset.luchiExternal, '_blank', 'noopener,noreferrer');
      }
    });
    doc.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.matches('[role="link"][tabindex="0"]')) {
        event.preventDefault(); event.target.click();
      }
    });
    doc.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.target;
      if (!form.dataset.luchiRoute) return;
      const url = new URL(form.dataset.luchiRoute || path, 'https://replica.invalid');
      url.search = new URLSearchParams(new FormData(form)).toString();
      openPage(url.pathname + url.search);
    });
  }

  async function openPage(path, push = true) {
    const sequence = ++generation;
    try {
      const reply = await request(path);
      if (sequence !== generation) return;
      const html = new TextDecoder().decode(reply.body);
      if (!html) throw Error('page');
      frame.hidden = true;
      frame.onload = () => {
        if (sequence !== generation) return;
        bindFrame(path);
        frame.hidden = false; entry.hidden = true;
      };
      frame.srcdoc = prepare(html, path);
      if (push && currentPath !== path) {
        const id = crypto.randomUUID();
        routes.set(id, path);
        history.pushState({id}, '', location.pathname);
      }
      currentPath = path;
    } catch {
      if (sequence === generation) notice('Домашний ПК сейчас не ответил. Проверьте связь и повторите попытку.',
        'Повторить', () => openPage(path, push));
    }
  }

  async function start() {
    try {
      if (window.top !== window.self) return notice('Откройте личную ссылку в отдельной вкладке Safari.');
      if (invitation) {
        notice('Подключите этот браузер, чтобы открыть расписание с домашнего ПК.', 'Подключить iPhone', async () => {
          button.disabled = true;
          try {
            const keys = await window.redeemLuchiInvite(invitation, LuchiLink.gateway);
            invitation = '';
            await LuchiLink.saveKeys(keys);
            notice('Открываем календарь…');
            await openPage('/', false);
          } catch {
            notice('Не удалось подключить устройство. Проверьте связь или откройте новое приглашение.', 'Повторить', start);
          }
        });
      } else if (await LuchiLink.loadKeys()) {
        await openPage('/', false);
      } else {
        notice('Для первого входа откройте личную ссылку-приглашение на этом устройстве.');
      }
    } catch {
      notice('Для входа откройте страницу в обычной вкладке Safari с включённым хранилищем сайта.', 'Повторить', start);
    }
  }
  window.addEventListener('hashchange', () => {
    if (!location.hash) return;
    invitation = location.hash.slice(1);
    history.replaceState(null, '', location.pathname);
    ++generation;
    start();
  });
  window.addEventListener('popstate', e => {
    if (!location.hash) openPage(routes.get(e.state?.id) || '/', false);
  });
  window.addEventListener('pagehide', () => {
    ++generation;
    frame.onload = null;
    frame.removeAttribute('srcdoc');
    frame.hidden = true;
  });
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  start();
})();
