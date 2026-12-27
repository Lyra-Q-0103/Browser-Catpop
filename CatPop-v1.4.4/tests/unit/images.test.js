import { afterEach, expect, test, vi } from 'vitest';
import { fetchOnlineCat, loadCatImage } from '../../images.js';

const url = 'https://cataas.com/cat?width=800&height=800';
const controller = () => new AbortController();
const raster = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
const missing = () => new Response(null, { status: 404 });
const setup = (fetch, packaged = []) => {
  vi.stubGlobal('chrome', {
    runtime: { getURL: path => 'chrome-extension://catpop/' + path },
    storage: { local: { get: async () => ({}) } },
  });
  vi.stubGlobal('fetch', (request, options) => request.endsWith('/cats/index.json')
    ? Promise.resolve(Response.json(packaged)) : fetch(request, options));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close() {} })));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {}, fillRect() {} }; }
    async convertToBlob() { return new Blob([Uint8Array.of(1, 2, 3)], { type: 'image/jpeg' }); }
  });
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('prefers local images without evaluating online authorization', async () => {
  const authorize = vi.fn(controller);
  const fetch = vi.fn(raster);
  setup(fetch, ['../outside.jpg', 'custom cat.png']);
  expect(await loadCatImage(1, authorize, vi.fn())).toEqual({
    image: { mime: 'image/jpeg', data: 'AQID', online: false },
  });
  expect(authorize).not.toHaveBeenCalled();
  expect(fetch.mock.calls.map(call => call[0])).toEqual(['chrome-extension://catpop/cats/custom%20cat.png']);
});

test('missing images do not go online without consent', async () => {
  const fetch = vi.fn(missing);
  setup(fetch);
  expect(await loadCatImage(2, () => ({ status: 'offline' }), vi.fn())).toEqual({ status: 'offline' });
  expect(fetch.mock.calls.map(call => call[0]).sort()).toEqual([
    'chrome-extension://catpop/cats/cat1.jpg', 'chrome-extension://catpop/cats/cat2.jpg',
  ]);
});

test('optional fetch omits credentials and referrer and forbids redirects', async () => {
  const fetch = vi.fn(request => request === url ? raster() : missing());
  const done = vi.fn();
  setup(fetch);
  const abort = controller();
  expect(await loadCatImage(1, () => ({ controller: abort }), done)).toMatchObject({ image: { online: true } });
  expect(fetch).toHaveBeenCalledWith(url, {
    method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    cache: 'no-store', signal: abort.signal,
  });
  expect(done).toHaveBeenCalledWith(abort);
});

test('online-first uses the provider without looking up local photos', async () => {
  const fetch = vi.fn(raster);
  setup(fetch, ['my-cat.png']);
  const result = await loadCatImage(1, () => ({ controller: controller() }), vi.fn(), true);
  expect(result).toMatchObject({ image: { online: true } });
  expect(fetch.mock.calls.map(call => call[0])).toEqual([url]);
});

test('online-first falls back to a local photo after a connection failure', async () => {
  const fetch = vi.fn(async request => {
    if (request === url) throw new TypeError('Failed to fetch');
    return raster();
  });
  setup(fetch, ['my-cat.png']);
  const result = await loadCatImage(1, () => ({ controller: controller() }), vi.fn(), true);
  expect(result).toMatchObject({ image: { online: false }, status: 'network' });
  expect(fetch.mock.calls.map(call => call[0])).toEqual([url, 'chrome-extension://catpop/cats/my-cat.png']);
});

test.each([
  () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
  () => new Response(null, { headers: { 'content-type': 'image/jpeg', 'content-length': '3145728' } }),
  () => new Response(new Uint8Array(2 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/png' } }),
])('rejects unsupported and oversized responses', async response => {
  setup(vi.fn(response));
  expect(await fetchOnlineCat(controller())).toEqual({ status: 'invalid' });
  expect(globalThis.createImageBitmap).not.toHaveBeenCalled();
});

test('distinguishes an unreachable provider from a timeout', async () => {
  setup(vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  expect(await fetchOnlineCat(controller())).toEqual({ status: 'network' });
  vi.useFakeTimers();
  setup((_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const result = fetchOnlineCat(controller());
  await vi.advanceTimersByTimeAsync(12_000);
  expect(await result).toEqual({ status: 'timeout' });
});
