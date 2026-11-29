'use strict';
(() => {
  let invitation = window.luchiInvitation;
  delete window.luchiInvitation;
  const base = new URL('./', location.href);
  const frame = document.getElementById('dashboard');
  const entry = document.getElementById('entry');
  const message = document.getElementById('message');
  const button = document.getElementById('action');
  const homeLaunch = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches ||
    new URLSearchParams(location.search).get('launch') === 'home';
  const bookmarkPath = location.pathname + (homeLaunch ? '?launch=home' : '');
  const codeForm = document.getElementById('code-form');
  const codeInput = document.getElementById('connection-code');
  const codePattern = /^[A-Za-z0-9_-]{43}$/;
  const routes = new Map();
  let currentPath = '/', generation = 0;
  const refreshInterval = 60_000;
  let displayedGeneration = -1, lastHtml = '', lastCheck = 0, timer, refreshing = false;
  let reads = Promise.resolve();

  function notice(text, action, handler) {
    displayedGeneration = -1;
    lastHtml = '';
    clearTimeout(timer);
    entry.hidden = false;
    frame.hidden = true;
    message.textContent = text;
    if (codeForm) codeForm.hidden = true;
    if (codeInput) codeInput.value = '';
    button.hidden = !action;
    button.disabled = false;
    button.textContent = action || '';
    button.onclick = handler || null;
  }

  async function request(path) {
    if (typeof path !== 'string' || path.length > 4096 || !/^\/(?!\/)/.test(path) || /[\\#\u0000-\u001f]/.test(path)) {
      throw Error('route');
    }
    const route = new URL(path, 'https://replica.invalid');
    let endpoint = path;
    if (route.pathname === '/') endpoint = '/mobile/calendar' + route.search;
    else if (/^\/(?:consultations$|(?:patients|chat)(?:\/|$)|reference\/)/.test(route.pathname)) endpoint = '/mobile' + path;
    const result = await LuchiLink.read(endpoint);
    if (result.status === 401 || result.status === 403) throw Error('device-rejected');
    if (result.type.split(';')[0] !== 'text/html') throw Error('type');
    return result;
  }

  function readPage(path, sequence) {
    const next = reads.then(() => sequence === generation ? request(path) : null);
    reads = next.then(() => {}, () => {});
    return next;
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
    return template;
  }

  function frameDocument(template) {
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

  function activeSchedule() {
    return document.visibilityState === 'visible' && displayedGeneration === generation &&
      !frame.hidden && ['/', '/consultations'].includes(currentPath.split('?')[0]);
  }

  function scheduleRefresh() {
    clearTimeout(timer);
    if (activeSchedule() && !refreshing) {
      timer = setTimeout(refreshSchedule, Math.max(0, refreshInterval - (Date.now() - lastCheck)));
    }
  }

  async function refreshSchedule() {
    if (!activeSchedule() || refreshing) return;
    const sequence = generation;
    refreshing = true;
    lastCheck = Date.now();
    try {
      const reply = await readPage(currentPath, sequence);
      if (sequence !== generation || !activeSchedule() || reply.status !== 200) return;
      const html = new TextDecoder().decode(reply.body);
      if (!html || html === lastHtml) return;
      const doc = frame.contentDocument;
      const content = doc.querySelector('.page-wrapper');
      const scrollRegion = '.consultations-scroll, .day-panel-scroll';
      const list = content?.querySelector(scrollRegion);
      const listFocused = list && doc.activeElement === list;
      const focusedDisclosure = doc.activeElement?.closest('summary')?.parentElement;
      const disclosureId = content?.contains(focusedDisclosure) ? focusedDisclosure.id : '';
      if (!content || (!listFocused && !disclosureId && content.contains(doc.activeElement))) return;
      const fresh = prepare(html, currentPath).content.querySelector('.page-wrapper');
      if (!fresh) return;
      const draft = content.querySelector('input[name=q]');
      if (draft) {
        const input = fresh.querySelector('input[name=q]');
        if (input) input.value = draft.value;
      }
      for (const disclosure of content.querySelectorAll('details[id][open]')) {
        const replacement = Array.from(fresh.querySelectorAll('details[id]')).find(item => item.id === disclosure.id);
        if (replacement) replacement.open = true;
      }
      const view = doc.defaultView;
      const x = view.scrollX, y = view.scrollY;
      const left = list?.scrollLeft, top = list?.scrollTop;
      content.replaceWith(fresh);
      if (list) {
        const updatedList = fresh.querySelector(scrollRegion);
        if (listFocused) updatedList?.focus({preventScroll: true});
        updatedList?.scrollTo(left, top);
      }
      if (disclosureId) doc.getElementById(disclosureId)?.querySelector('summary')?.focus({preventScroll: true});
      view.scrollTo(x, y);
      lastHtml = html;
    } catch {
      // Leave the current readable snapshot in place until the next check.
    } finally {
      refreshing = false;
      scheduleRefresh();
    }
  }

  async function openPage(path, push = true, onRejected) {
    const sequence = ++generation;
    clearTimeout(timer);
    try {
      const reply = await readPage(path, sequence);
      if (sequence !== generation) return;
      const html = new TextDecoder().decode(reply.body);
      if (!html) throw Error('page');
      clearConnectQuery();
      frame.hidden = true;
      frame.onload = () => {
        if (sequence !== generation) return;
        bindFrame(path);
        frame.hidden = false; entry.hidden = true;
        displayedGeneration = sequence;
        lastHtml = html;
        lastCheck = Date.now();
        scheduleRefresh();
      };
      frame.srcdoc = frameDocument(prepare(html, path));
      if (push && currentPath !== path) {
        const id = crypto.randomUUID();
        routes.set(id, path);
        history.pushState({id}, '', bookmarkPath);
      }
      currentPath = path;
    } catch (error) {
      if (sequence !== generation) return;
      if (error.message === 'device-rejected' && onRejected) return onRejected();
      notice('Домашний ПК сейчас не ответил. Проверьте связь и повторите попытку.',
        'Повторить', () => openPage(path, push, onRejected));
    }
  }

  function manualConnection() {
    return homeLaunch || new URLSearchParams(location.search).get('connect') === '1';
  }

  function clearConnectQuery() {
    if (manualConnection() && location.pathname + location.search !== bookmarkPath) {
      history.replaceState(history.state, '', bookmarkPath);
    }
  }

  async function connect(code, retry) {
    const sequence = generation;
    notice('Подключаем iPhone…');
    try {
      const keys = await window.redeemLuchiInvite(code, LuchiLink.gateway);
      if (sequence !== generation) return;
      await LuchiLink.saveKeys(keys);
      if (sequence !== generation) return;
      invitation = '';
      clearConnectQuery();
      notice('Открываем календарь…');
      await openPage('/', false);
    } catch {
      if (sequence === generation) notice('Не удалось подключить устройство. Проверьте связь или используйте новое приглашение.', 'Повторить', retry);
    }
  }

  function showInvitation() {
    notice('Подключите этот браузер, чтобы открыть расписание с домашнего ПК.', 'Подключить iPhone',
      () => connect(invitation, showInvitation));
  }

  function showCodeForm() {
    if (!codeForm || !codeInput) {
      // Some existing shortcuts still serve the entry markup from before the form.
      notice('Введите код из личного приглашения.', 'Код подключения', () => {
        const code = window.prompt('Код подключения')?.trim();
        if (codePattern.test(code || '')) connect(code, showCodeForm);
      });
      return;
    }
    notice('Вставьте код из личного приглашения.');
    codeForm.hidden = false;
  }

  codeForm?.addEventListener('submit', event => {
    event.preventDefault();
    if (codeForm.hidden || !manualConnection()) return;
    const code = codeInput.value.trim();
    if (!codePattern.test(code)) {
      message.textContent = 'Код должен содержать 43 символа. Скопируйте его целиком.';
      codeInput.focus();
      return;
    }
    connect(code, showCodeForm);
  });

  async function start() {
    const sequence = ++generation;
    const enroll = codePattern.test(invitation || '') ? showInvitation : manualConnection() ? showCodeForm : null;
    const home = new URL('../../', base);
    try {
      const keys = await LuchiLink.loadKeys();
      if (sequence !== generation) return;
      if (!keys && !enroll) return location.replace(home);
      if (window.top !== window.self) return notice('Откройте личную ссылку в отдельной вкладке Safari.');
      if (keys) await openPage('/', false, enroll);
      else enroll();
    } catch {
      if (sequence !== generation) return;
      if (!enroll) return location.replace(home);
      notice('Для входа откройте страницу в обычной вкладке Safari с включённым хранилищем сайта.', 'Повторить', start);
    }
  }
  window.addEventListener('hashchange', () => {
    if (!location.hash) return;
    invitation = location.hash.slice(1);
    history.replaceState(null, '', bookmarkPath);
    ++generation;
    start();
  });
  window.addEventListener('popstate', e => {
    if (!location.hash) openPage(routes.get(e.state?.id) || '/', false);
  });
  window.addEventListener('pagehide', () => {
    ++generation;
    lastHtml = '';
    if (codeInput) codeInput.value = '';
    clearTimeout(timer);
    frame.onload = null;
    frame.removeAttribute('srcdoc');
    frame.hidden = true;
  });
  document.addEventListener('visibilitychange', scheduleRefresh);
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  start();
})();
