import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

const project = fileURLToPath(new URL('../../', import.meta.url));
const useEdge = process.env.CATPOP_E2E_BROWSER === 'msedge';
const onlineUrl = 'https://cataas.com/cat?width=800&height=800';
const files = ['manifest.json', 'config.js', 'policy.js', 'images.js', 'background.js', 'content.js',
  'popup.html', 'popup.js', 'popup.css', 'cat-library.js', 'icons'];
const site = 'http://catpop.test/';
const strictSite = site + 'strict';
const storeKey = 'catpop_v13';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGPQ2BIFRAwQCgAhLgTZWaF5xQAAAABJRU5ErkJggg==', 'base64',
);

const fixture = test.extend({
  app: async ({}, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'catpop-e2e-'));
    const extension = join(dir, 'extension');
    const profile = join(dir, 'profile');
    await mkdir(extension);
    await Promise.all(files.map(file => cp(join(project, file), join(extension, file), { recursive: true })));
    await mkdir(join(extension, 'cats'));
    const sourceCats = join(project, 'cats');
    for (const name of await readdir(sourceCats)) {
      if (name.endsWith('.txt') || name === 'index.json') await cp(join(sourceCats, name), join(extension, 'cats', name));
    }
    let context;
    const close = async () => {
      await context?.close();
      context = undefined;
    };
    const start = async (openPanel = true) => {
      context = await chromium.launchPersistentContext(profile, {
        channel: useEdge ? 'msedge' : 'chromium',
        ignoreDefaultArgs: useEdge ? ['--disable-extensions'] : undefined,
        args: [
          ...(useEdge ? ['--enable-unsafe-extension-debugging'] :
            ['--disable-extensions-except=' + extension, '--load-extension=' + extension]),
          '--disable-background-networking',
          '--host-resolver-rules=MAP * ~NOTFOUND',
        ],
      });
      if (useEdge) {
        const cdp = await context.browser().newBrowserCDPSession();
        await cdp.send('Extensions.loadUnpacked', { path: extension });
        await cdp.detach();
      }
      await context.route('http://**/*', route => route.fulfill({
        status: 200,
        headers: route.request().url() === strictSite
          ? { 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" } : {},
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><title>测试网页</title><h1>CatPop test</h1>',
      }));
      const isCatPop = worker => /^chrome-extension:\/\/[^/]+\/background\.js$/.test(worker.url());
      const worker = context.serviceWorkers().find(isCatPop) ??
        await context.waitForEvent('serviceworker', { predicate: isCatPop });
      const extensionId = new URL(worker.url()).hostname;
      if (!openPanel) return { context, worker, page: await context.newPage(), extensionId };
      const popup = await context.newPage();
      await popup.goto('chrome-extension://' + extensionId + '/popup.html');
      await expect(popup.locator('#onlineImages')).toBeEnabled();
      const page = await context.newPage();
      const send = (type, fields = {}) => popup.evaluate(
        message => chrome.runtime.sendMessage(message), { type, ...fields },
      );
      const status = () => send('status', { panelVisible: false });
      return { context, worker, page, popup, send, status, extensionId };
    };
    try { await use({ extension, start, close }); }
    finally {
      await close();
      await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    }
  },
});

function findNode(node, predicate) {
  if (predicate(node)) return node;
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    const result = findNode(child, predicate);
    if (result) return result;
  }
  return null;
}

async function overlayNode(cdp, predicate) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const host = findNode(root, node => node.attributes?.includes('catpop-overlay'));
  return host && findNode(host, predicate);
}

async function clickReminder(page, cdp, label) {
  const button = await overlayNode(cdp, node => node.nodeName === 'BUTTON' &&
    node.children?.some(child => child.nodeValue === label));
  expect(button?.backendNodeId).toBeTruthy();
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: button.backendNodeId });
  const [x1, y1, , , x2, y2] = model.content;
  await page.mouse.click((x1 + x2) / 2, (y1 + y2) / 2);
}

fixture('counts and reminds with the toolbar closed when the current page still has focus', async ({ app }) => {
  const config = join(app.extension, 'config.js');
  await writeFile(config, (await readFile(config, 'utf8')).replace('THRESHOLD: 600', 'THRESHOLD: 3'));
  const photo = process.env.CATPOP_E2E_LOCAL_PHOTO;
  const filename = photo ? 'personal photo.JPG' : 'automatic reminder.png';
  const path = join(app.extension, 'cats', filename);
  if (photo) await cp(photo, path);
  else await writeFile(path, png);
  await writeFile(join(app.extension, 'cats', 'index.json'), JSON.stringify([filename]));
  const { context, page, worker } = await app.start(false);
  await worker.evaluate(() => {
    const getWindow = chrome.windows.get.bind(chrome.windows);
    globalThis.catpopMockMinimized = true;
    globalThis.catpopPageBeats = 0;
    chrome.windows.get = async id => ({
      ...await getWindow(id), focused: false, state: globalThis.catpopMockMinimized ? 'minimized' : 'normal',
    });
    chrome.runtime.onMessage.addListener(message => {
      if (message.type === 'beat') globalThis.catpopPageBeats++;
    });
  });
  await page.goto(site);
  await page.bringToFront();
  expect(await page.evaluate(() => document.hasFocus())).toBe(true);
  await expect.poll(() => worker.evaluate(() => globalThis.catpopPageBeats)).toBeGreaterThanOrEqual(4);
  await expect(page.locator('#catpop-overlay')).toHaveCount(0);
  expect(await worker.evaluate(async key => (await chrome.storage.local.get(key))[key].ms, storeKey)).toBe(0);
  await worker.evaluate(() => { globalThis.catpopMockMinimized = false; });
  await expect(page.locator('#catpop-overlay')).toHaveCount(1, { timeout: 8500 });
  const cdp = await context.newCDPSession(page);
  await expect.poll(async () => {
    const canvas = await overlayNode(cdp, node => node.nodeName === 'CANVAS');
    return canvas && !canvas.attributes.includes('hidden');
  }).toBe(true);
});

fixture('toolbar popup keeps counting when the browser reports the window unfocused', async ({ app }) => {
  test.skip(useEdge, 'Headless Edge opens the native action popup hidden and closes it before it can tick.');
  const config = join(app.extension, 'config.js');
  await writeFile(config, (await readFile(config, 'utf8')).replace('THRESHOLD: 600', 'THRESHOLD: 4'));
  const script = join(app.extension, 'content.js');
  await writeFile(script, 'document.hasFocus = () => false;\n' + await readFile(script, 'utf8'));
  const { page, popup, worker, status } = await app.start();
  await page.goto(site);
  await page.bringToFront();
  await expect.poll(async () => (await status()).ms).toBeGreaterThan(0);
  await worker.evaluate(() => {
    const getWindow = chrome.windows.get.bind(chrome.windows);
    globalThis.catpopWindowState = 'normal';
    chrome.windows.get = async id => ({
      ...await getWindow(id), focused: false, state: globalThis.catpopWindowState,
    });
  });
  const background = await status();
  expect(background.status).toBe('浏览器不在前台');
  await popup.bringToFront();
  await expect(popup.locator('#status')).toHaveText('浏览器不在前台');
  expect((await status()).ms).toBe(background.ms);

  await popup.close();
  await page.bringToFront();
  await worker.evaluate(() => chrome.action.openPopup());
  await expect.poll(() => worker.evaluate(async key => (await chrome.storage.local.get(key))[key].ms,
    storeKey), { timeout: 9000 }).toBe(4000);
});

fixture('offline reminder, closed shadow, bounded reattachment and trusted reset', async ({ app }) => {
  const { context, page, popup, worker, send, status } = await app.start();
  const remote = [];
  context.on('request', request => { if (request.url().startsWith('https://cataas.com/')) remote.push(request.url()); });
  await worker.evaluate(() => {
    const fetch = globalThis.fetch;
    globalThis.catpopExternalAttempts = 0;
    globalThis.fetch = (url, options) => {
      if (String(url).startsWith('https:')) globalThis.catpopExternalAttempts++;
      return fetch(url, options);
    };
  });
  await page.goto(strictSite);
  await page.bringToFront();
  await expect(popup.locator('#onlineImages')).toHaveAttribute('aria-pressed', 'false');
  expect(await send('summon')).toEqual({ ok: true });
  const host = page.locator('#catpop-overlay');
  await expect(host).toHaveCount(1);
  expect(await host.evaluate(node => node.shadowRoot)).toBe(null);
  const cdp = await context.newCDPSession(page);
  const cdpHost = await overlayNode(cdp, node => node.attributes?.includes('catpop-overlay'));
  expect(cdpHost.shadowRoots[0].shadowRootType).toBe('closed');
  await expect.poll(() => worker.evaluate(async () =>
    (await chrome.storage.session.get('catpop_reminder')).catpop_reminder?.imageRequested,
  )).toBe(true);
  const fallback = await overlayNode(cdp, node => node.attributes?.includes('fallback'));
  expect(fallback.attributes).not.toContain('hidden');
  await expect(popup.locator('#onlineImages')).toHaveAttribute('aria-pressed', 'false');
  await host.evaluate(node => node.remove());
  await expect(host).toHaveCount(1);
  await host.evaluate(node => node.remove());
  await expect(host).toHaveCount(0);
  await expect(page).toHaveTitle('测试网页');
  expect(await send('summon')).toEqual({ ok: true });
  await expect(host).toHaveCount(1);
  await clickReminder(page, cdp, '好猫，清零');
  await expect(host).toHaveCount(0);
  expect((await status()).ms).toBeLessThan(1000);
  expect(await worker.evaluate(() => globalThis.catpopExternalAttempts)).toBe(0);
  expect(remote).toEqual([]);
});

fixture('strict site displays a local image with a custom filename without a web-accessible URL', async ({ app }) => {
  const filename = '202612-三花猫 1.PNG';
  await writeFile(join(app.extension, 'cats', filename), png);
  const script = join(app.extension, 'content.js');
  await writeFile(script, 'document.hasFocus = () => false;\n' + await readFile(script, 'utf8'));
  const { context, page, worker, send, extensionId } = await app.start();
  await expect.poll(() => worker.evaluate(async () =>
    (await chrome.storage.local.get('catpop_local_cat_names')).catpop_local_cat_names,
  )).toEqual([filename]);
  expect(await worker.evaluate(async file => {
    const response = await fetch(chrome.runtime.getURL('cats/' + encodeURIComponent(file)));
    const bitmap = await createImageBitmap(await response.blob());
    const width = bitmap.width;
    bitmap.close();
    return { status: response.status, width, mime: response.headers.get('content-type') };
  }, filename)).toMatchObject({ status: 200, width: 2 });
  await page.goto(strictSite);
  await page.bringToFront();
  await worker.evaluate(() => {
    const send = chrome.tabs.sendMessage.bind(chrome.tabs);
    const getWindow = chrome.windows.get.bind(chrome.windows);
    let blurUntil = 0;
    chrome.tabs.sendMessage = (id, message, options) => {
      if (message.type === 'showCat') blurUntil = Date.now() + 450;
      return send(id, message, options);
    };
    chrome.windows.get = async id => {
      const current = await getWindow(id);
      return { ...current, focused: Date.now() >= blurUntil && current.focused };
    };
  });
  expect(await send('summon')).toEqual({ ok: true });
  const cdp = await context.newCDPSession(page);
  await expect.poll(async () => {
    const canvas = await overlayNode(cdp, node => node.nodeName === 'CANVAS');
    return canvas && !canvas.attributes.includes('hidden');
  }).toBe(true);
  await page.goto(site);
  expect(await loadImage(page, 'chrome-extension://' + extensionId + '/cats/' + encodeURIComponent(filename))).toBe(false);
});

fixture('separates timing whitelist from injection exclusions and rejects wrong senders', async ({ app }) => {
  const { page, send, status, worker } = await app.start();
  await page.goto('http://mail.google.com/');
  await page.bringToFront();
  expect((await send('summon')).ok).toBe(false);
  expect(await page.evaluate(() => typeof globalThis.chrome?.runtime?.sendMessage)).toBe('undefined');
  expect(await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    try { await chrome.tabs.sendMessage(tab.id, { type: 'pingCat' }, { frameId: 0 }); return true; }
    catch { return false; }
  })).toBe(false);
  await page.goto('http://docs.google.com/');
  await page.bringToFront();
  expect(await send('summon')).toEqual({ ok: true });
  const before = await status();
  expect(before.status).toBe('白名单：不计时');
  expect((await send('snooze')).ok).toBe(false);
  expect((await send('invalid')).ok).toBe(false);
  expect((await send('setOnline', { enabled: true })).ok).toBe(false);
  await page.goto('http://docs.google.com.example.org/');
  await expect.poll(async () => (await status()).ms).toBeGreaterThan(before.ms);
});

fixture('automatic threshold, snooze and persistence across browser restart', async ({ app }) => {
  const file = join(app.extension, 'config.js');
  await writeFile(file, (await readFile(file, 'utf8')).replace('THRESHOLD: 600', 'THRESHOLD: 2'));
  let browser = await app.start();
  await browser.page.goto(site);
  await browser.page.bringToFront();
  await expect(browser.page.locator('#catpop-overlay')).toHaveCount(1, { timeout: 9000 });
  const cdp = await browser.context.newCDPSession(browser.page);
  await clickReminder(browser.page, cdp, '再看10分钟');
  await expect(browser.page.locator('#catpop-overlay')).toHaveCount(0);
  const first = await browser.status();
  expect(first.ms).toBe(2000);
  expect(first.snoozeUntil).toBeGreaterThan(Date.now());
  expect(await browser.worker.evaluate(async key => (await chrome.storage.local.get(key))[key].ms, storeKey)).toBe(2000);
  await app.close();
  browser = await app.start();
  expect(await browser.status()).toMatchObject({ ms: first.ms, snoozeUntil: first.snoozeUntil });
});

fixture('optional image toggle controls the sole remote fallback and can be revoked', async ({ app }) => {
  const script = join(app.extension, 'content.js');
  await writeFile(script, 'document.hasFocus = () => false;\n' + await readFile(script, 'utf8'));
  const { context, page, popup, worker, send } = await app.start();
  // Headless tests exercise the popup and worker with an in-process stand-in for Chrome's permission prompt.
  await popup.evaluate(() => {
    chrome.permissions.request = async () => true;
    chrome.permissions.contains = async () => true;
    chrome.permissions.remove = async () => true;
  });
  await worker.evaluate(async data => {
    const fetch = globalThis.fetch;
    const getWindow = chrome.windows.get.bind(chrome.windows);
    let loseFocusAfterLocalLookup = true, temporarilyUnfocused = false;
    globalThis.catpopOnlineFocusTransitions = 0;
    chrome.windows.get = async id => {
      const window = await getWindow(id);
      if (!temporarilyUnfocused) return window;
      temporarilyUnfocused = false;
      globalThis.catpopOnlineFocusTransitions++;
      return { ...window, focused: false };
    };
    chrome.permissions.contains = async () => true;
    globalThis.catpopOnlineRequests = [];
    globalThis.fetch = (url, options) => {
      if (String(url).endsWith('/cats/index.json') && loseFocusAfterLocalLookup) {
        loseFocusAfterLocalLookup = false;
        temporarilyUnfocused = true;
      }
      if (!String(url).startsWith('https:')) return fetch(url, options);
      globalThis.catpopOnlineRequests.push({
        url, credentials: options.credentials, redirect: options.redirect,
        referrerPolicy: options.referrerPolicy,
      });
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
      return Promise.resolve(new Response(bytes, { headers: { 'content-type': 'image/png' } }));
    };
  }, png.toString('base64'));
  const toggle = popup.locator('#onlineImages');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(popup.locator('#testOnline')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await popup.route(onlineUrl, route => route.fulfill({ body: png, contentType: 'image/png' }));
  await popup.locator('#testOnline').click();
  await expect(popup.locator('#onlinePreviewImage')).toBeVisible();
  await expect(popup.locator('#onlinePreviewStatus')).toHaveText('在线猫图加载成功');
  await popup.unroute(onlineUrl);
  await popup.route(onlineUrl, route => route.abort());
  await popup.locator('#testOnline').click();
  await expect(popup.locator('#onlinePreviewStatus')).toHaveText('无法连接 CATAAS，请稍后再试。');
  await expect(popup.locator('#onlinePreviewImage')).toBeHidden();
  await page.goto(strictSite);
  await page.bringToFront();
  expect(await send('summon')).toEqual({ ok: true });
  const cdp = await context.newCDPSession(page);
  await expect.poll(async () => {
    const canvas = await overlayNode(cdp, node => node.nodeName === 'CANVAS');
    return canvas && !canvas.attributes.includes('hidden');
  }).toBe(true);
  const requests = () => worker.evaluate(() => globalThis.catpopOnlineRequests);
  expect(await requests()).toEqual([{
    url: onlineUrl, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  }]);
  expect(await worker.evaluate(() => globalThis.catpopOnlineFocusTransitions)).toBe(1);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.bringToFront();
  expect(await send('summon')).toEqual({ ok: true });
  await expect.poll(() => worker.evaluate(async () =>
    (await chrome.storage.session.get('catpop_reminder')).catpop_reminder?.imageRequested,
  )).toBe(true);
  expect(await requests()).toHaveLength(1);
});

fixture('online-first shows an online cat even with a local library and falls back offline', async ({ app }) => {
  const cats = join(app.extension, 'cats');
  await writeFile(join(cats, 'local-cat.png'), png);
  await writeFile(join(cats, 'index.json'), JSON.stringify(['local-cat.png']));
  const { context, popup, worker, page, send, status } = await app.start();
  await popup.evaluate(() => { chrome.permissions.request = async () => true; });
  await worker.evaluate(() => {
    chrome.permissions.contains = async () => true;
    const fetch = globalThis.fetch;
    globalThis.catpopOnlineCalls = 0;
    globalThis.fetch = async (url, options) => {
      if (!String(url).startsWith('https://cataas.com/')) return fetch(url, options);
      globalThis.catpopOnlineCalls++;
      if (globalThis.catpopSimulateOffline) throw new TypeError('Failed to fetch');
      const canvas = new OffscreenCanvas(3, 3);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ff8d00';
      ctx.fillRect(0, 0, 3, 3);
      const image = await canvas.convertToBlob();
      return new Response(image, { headers: { 'content-type': image.type } });
    };
  });

  const source = popup.locator('#onlineFirst');
  await expect(source).toBeHidden();
  expect((await send('setOnlineFirst', { enabled: true })).ok).toBe(false);
  await popup.locator('#onlineImages').click();
  await expect(source).toHaveValue('local');
  await page.goto(strictSite);
  await page.bringToFront();
  const cdp = await context.newCDPSession(page);
  const imageWidth = async () => {
    const canvas = await overlayNode(cdp, node => node.nodeName === 'CANVAS');
    if (!canvas || canvas.attributes.includes('hidden')) return 0;
    return Number(canvas.attributes[canvas.attributes.indexOf('width') + 1]);
  };
  const calls = () => worker.evaluate(() => globalThis.catpopOnlineCalls);
  expect(await send('summon')).toEqual({ ok: true });
  await expect.poll(imageWidth).toBe(2);
  expect(await calls()).toBe(0);

  await popup.bringToFront();
  await source.press('End');
  await expect.poll(async () => (await status()).onlineFirst).toBe(true);
  await popup.reload();
  await expect(source).toHaveValue('online');
  await page.bringToFront();
  expect(await send('summon')).toEqual({ ok: true });
  await expect.poll(imageWidth).toBe(3);
  expect(await calls()).toBe(1);

  await worker.evaluate(() => { globalThis.catpopSimulateOffline = true; });
  expect(await send('summon')).toEqual({ ok: true });
  await expect.poll(imageWidth).toBe(2);
  expect(await calls()).toBe(2);
});

fixture('checkpoints elapsed time in batches and flushes when leaving the foreground tab', async ({ app }) => {
  const { context, page, worker, status } = await app.start();
  const saved = () => worker.evaluate(async key => (await chrome.storage.local.get(key))[key].ms, storeKey);
  await page.goto(site);
  await page.bringToFront();
  const starting = await saved();
  await expect.poll(async () => (await status()).ms).toBeGreaterThan(starting);
  expect(await saved()).toBe(starting);
  await expect.poll(saved, { timeout: 13_000 }).toBeGreaterThan(starting);
  const checkpoint = await saved();
  await expect.poll(async () => (await status()).ms).toBeGreaterThan(checkpoint);
  const other = await context.newPage();
  await other.goto('http://docs.google.com/');
  await other.bringToFront();
  await expect.poll(saved).toBeGreaterThan(checkpoint);
});

fixture('a reminder remains actionable after a forced service worker stop', async ({ app }) => {
  const { context, page, worker, send, status } = await app.start();
  await page.goto(site);
  await page.bringToFront();
  expect(await send('summon')).toEqual({ ok: true });
  const cdp = await context.newCDPSession(page);
  await worker.evaluate(() => { globalThis.catpopBeforeStop = true; });
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await expect.poll(async () => {
    await status();
    return worker.evaluate(() => globalThis.catpopBeforeStop).catch(() => null);
  }).toBe(undefined);
  await clickReminder(page, cdp, '再看10分钟');
  await expect(page.locator('#catpop-overlay')).toHaveCount(0);
  expect((await status()).snoozeUntil).toBeGreaterThan(Date.now());
});

fixture('extension reload cleans up old overlays and migrates a saved v1.3.1 record', async ({ app }) => {
  const { page, worker, send, extensionId } = await app.start();
  await page.goto(site);
  await page.bringToFront();
  expect(await send('summon')).toEqual({ ok: true });
  const host = page.locator('#catpop-overlay');
  await expect(host).toHaveCount(1);
  const old = {
    ms: 45_000, paused: true, lastBeat: Date.now(), lastTab: 1,
    dismissSeq: 9, reported: 1, logs: [{ time: Date.now(), level: 'info', message: 'v1.3.1 log' }],
  };
  await worker.evaluate(async ({ key, state }) => {
    await chrome.storage.local.set({ [key]: state, doom_t: 120 });
    setTimeout(() => chrome.runtime.reload(), 50);
  }, { key: storeKey, state: old });
  await expect(host).toHaveCount(0, { timeout: 8000 });
  await expect(page).toHaveTitle('测试网页');
  // Command-line sideloading can leave the extension unloaded after runtime.reload().
  // Relaunch the same test profile and path to check the preserved on-disk record.
  await app.close();
  const fresh = await app.start();
  expect(fresh.extensionId).toBe(extensionId);
  await expect(fresh.popup.locator('#status')).toHaveText('已手动暂停');
  const next = await fresh.status();
  expect(next).toMatchObject({ ms: old.ms, paused: true, onlineImages: false });
  expect(next.logs).toContainEqual(old.logs[0]);
  await fresh.page.goto(site);
  await fresh.page.bringToFront();
  expect(await fresh.send('summon')).toEqual({ ok: true });
  await expect(fresh.page.locator('#catpop-overlay')).toHaveCount(1);
});

async function loadImage(page, url) {
  return page.evaluate(src => new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = src;
  }), url);
}

fixture('Chromium compatibility probe for use_dynamic_url', async ({ app }, info) => {
  const manifestPath = join(app.extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.web_accessible_resources = [{
    resources: ['cats/cat1.jpg'], matches: ['http://catpop.test/*'], use_dynamic_url: true,
  }];
  await writeFile(manifestPath, JSON.stringify(manifest));
  await writeFile(join(app.extension, 'cats', 'cat1.jpg'), png);
  const { context, page, worker, extensionId } = await app.start();
  const cdp = await context.newCDPSession(page);
  const { product } = await cdp.send('Browser.getVersion');
  info.annotations.push({ type: 'browser', description: product });
  await page.goto(site);
  const dynamic = await worker.evaluate(() => chrome.runtime.getURL('cats/cat1.jpg'));
  expect(new URL(dynamic).hostname).not.toBe(extensionId);
  expect(await loadImage(page, dynamic)).toBe(true);
  expect(await loadImage(page, 'chrome-extension://' + extensionId + '/cats/cat1.jpg')).toBe(false);
  await page.goto('http://other.test/');
  expect(await loadImage(page, dynamic)).toBe(false);
});
