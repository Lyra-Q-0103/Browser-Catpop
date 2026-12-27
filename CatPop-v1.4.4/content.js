/* CatPop v1.4.0 — 网页心跳与封闭提醒界面。 */
(() => {
  if (globalThis.__catpopV14) return;
  globalThis.__catpopV14 = true;
  const C = globalThis.CATPOP;
  const pageKey = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const send = (type, token) => chrome.runtime.sendMessage(token ? { type, pageKey, token } : { type, pageKey });
  const isToken = value => typeof value === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
  let overlay, suppressedToken, inFlight = false, disposed = false, generation = 0;
  let timer;

  function close() {
    if (!overlay) return;
    const { host, observer, markedTitle, originalTitle } = overlay;
    overlay = null;
    observer.disconnect();
    host.remove();
    if (document.title === markedTitle) document.title = originalTitle;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', inactive);
    window.removeEventListener('pageshow', beat);
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    close();
  }

  function isLive() {
    if (disposed) return false;
    if (globalThis.chrome?.runtime?.id) return true;
    dispose();
    return false;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  async function drawImage(view, canvas, fallback, hint) {
    try {
      let response = await send('catImage', view.token);
      // The toolbar may close before the browser reports the tab as focused.
      for (let attempt = 0; response?.retry && attempt < 3; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 300));
        if (overlay !== view || !isLive()) return;
        response = await send('catImage', view.token);
      }
      const image = response?.image;
      if (overlay !== view) return;
      if (!image) {
        hint.textContent = response?.hint ?? '猫图暂不可用，电子猫仍然值班。';
        return;
      }
      const bytes = Uint8Array.from(atob(image.data), char => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: image.mime }));
      try {
        if (overlay !== view) return;
        const scale = Math.min(1, 1600 / bitmap.width, 1200 / bitmap.height);
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        fallback.hidden = true;
        canvas.hidden = false;
        hint.textContent = response.hint ?? '';
      } finally { bitmap.close(); }
    } catch {
      if (isLive() && overlay === view) hint.textContent = '猫图暂不可用，电子猫仍然值班。';
    }
  }

  function show(token, manual = false) {
    if (overlay?.token === token) return;
    if (suppressedToken === token && !manual) return;
    suppressedToken = null;
    close();
    const host = element('div');
    host.id = 'catpop-overlay';
    host.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;inset:0!important;z-index:2147483647!important;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = new CSSStyleSheet();
    style.replaceSync(`
      :host{color-scheme:dark} [hidden]{display:none!important}
      .shade{box-sizing:border-box;position:fixed;inset:0;background:rgba(10,10,14,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;font:15px system-ui,sans-serif;color:#e9e6dd;padding:24px;text-align:center}
      canvas{max-width:min(80vw,850px);max-height:55vh;border-radius:14px;box-shadow:0 8px 40px #0009;object-fit:contain}
      .fallback{font-size:90px}.caption{font-size:16px}.buttons{display:flex;flex-wrap:wrap;justify-content:center;gap:12px}
      button{padding:11px 23px;border:0;border-radius:9px;background:#739e90;color:white;font:inherit;cursor:pointer}
      button+button{background:#444;color:#eee}button:disabled{opacity:.6;cursor:wait}.hint{font-size:12px;color:#b0aba5;min-height:15px}
    `);
    root.adoptedStyleSheets = [style];
    const shade = element('div', 'shade');
    shade.setAttribute('role', 'dialog');
    shade.setAttribute('aria-modal', 'true');
    shade.setAttribute('aria-label', '猫咪提醒');
    const canvas = element('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '猫咪');
    canvas.hidden = true;
    const fallback = element('div', 'fallback', '🐈');
    fallback.setAttribute('aria-hidden', 'true');
    const caption = element('div', 'caption', C.LINES[Math.floor(Math.random() * C.LINES.length)]);
    const row = element('div', 'buttons');
    const reset = element('button', '', '好猫，清零');
    const snooze = element('button', '', '再看' + C.SNOOZE / 60 + '分钟');
    const hint = element('div', 'hint', '正在查找猫图…');
    row.append(reset, snooze);
    shade.append(canvas, fallback, caption, row, hint);
    root.append(shade);

    const originalTitle = document.title;
    const markedTitle = '[猫] ' + originalTitle;
    const observer = new MutationObserver(() => {
      if (host.parentNode === document.documentElement && host.isConnected) return;
      if (!retried && isLive() && document.visibilityState === 'visible' && document.documentElement) {
        retried = true;
        mount();
      } else {
        suppressedToken = token;
        close();
      }
    });
    function mount() {
      observer.disconnect();
      document.documentElement.append(host);
      observer.observe(document, { childList: true });
      observer.observe(document.documentElement, { childList: true });
    }
    let retried = false;
    const view = { host, token, observer, markedTitle, originalTitle };
    overlay = view;
    document.title = markedTitle;
    mount();

    async function act(event, type) {
      if (!event.isTrusted || !isLive() || overlay !== view || !host.isConnected ||
          document.visibilityState !== 'visible' || reset.disabled) return;
      reset.disabled = true;
      snooze.disabled = true;
      generation++;
      try {
        const result = await send(type, token);
        if (overlay !== view) return;
        if (!result?.ok) throw new Error(result?.error ?? '后台没有响应');
        generation++;
        close();
      } catch (error) {
        if (!isLive() || overlay !== view) return;
        hint.textContent = '请重试：' + error.message;
        reset.disabled = false;
        snooze.disabled = false;
      }
    }

    reset.onclick = event => void act(event, 'dismissReminder');
    snooze.onclick = event => void act(event, 'snooze');
    void drawImage(view, canvas, fallback, hint);
  }

  async function beat() {
    if (!isLive() || inFlight || document.visibilityState !== 'visible') return;
    inFlight = true;
    const requestGeneration = generation;
    try {
      const result = await send('beat');
      if (!result?.ok || result.inactive || requestGeneration !== generation || !isLive() ||
          document.visibilityState !== 'visible') return;
      if (isToken(result.token)) show(result.token);
      else close();
    } catch { isLive(); }
    finally { inFlight = false; }
  }

  function inactive() {
    generation++;
    if (isLive()) send('inactive').catch(() => isLive());
  }

  function visibility() {
    if (document.visibilityState === 'visible') void beat();
    else inactive();
  }

  function onMessage(message, sender, reply) {
    if (!isLive() || sender.id !== chrome.runtime.id || sender.tab ||
        sender.url !== chrome.runtime.getURL('background.js')) return;
    if (message?.type === 'pingCat') {
      reply({ ok: true, pageKey, focused: document.visibilityState === 'visible' && document.hasFocus() });
    }
    if (message?.type === 'showCat' && message.pageKey === pageKey && isToken(message.token) &&
        document.visibilityState === 'visible') {
      generation++;
      show(message.token, message.manual === true);
      reply({ ok: true });
    }
  }

  chrome.runtime.onMessage.addListener(onMessage);
  timer = setInterval(beat, 1000);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', inactive);
  window.addEventListener('pageshow', beat);
  void beat();
})();
