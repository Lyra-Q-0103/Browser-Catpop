const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;
const ONLINE_URL = 'https://cataas.com/cat?width=800&height=800';
const ONLINE_TIMEOUT = 12_000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']);
const LOCAL_TYPES = new Set([...IMAGE_TYPES, 'image/bmp', 'image/x-ms-bmp']);
const LOCAL_MAX_BYTES = 24 * 1024 * 1024;
export const CAT_FILES_KEY = 'catpop_local_cat_names';
const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
export const onlineImageHints = Object.freeze({
  offline: '本地猫图不可用，在线备用猫图已关闭。',
  permission: '未获 CATAAS 访问权限，请重新启用在线备用猫图。',
  inactive: '网页暂时离开前台，在线取图未开始。',
  network: '无法连接 CATAAS，请稍后再试。',
  timeout: 'CATAAS 取图超时，请稍后再试。',
  invalid: 'CATAAS 没有返回可显示的图片。',
  cancelled: '在线取图已取消。',
});

export function catFileNames(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.slice(0, 500).filter(name => typeof name === 'string' && name.length <= 256 &&
    !/[\\/\u0000]/.test(name) && IMAGE_EXTENSIONS.test(name)))];
}

async function readImage(response, local = false) {
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const maxBytes = local ? LOCAL_MAX_BYTES : MAX_BYTES;
  const types = local ? LOCAL_TYPES : IMAGE_TYPES;
  if (!response.ok || !types.has(mime) || !response.body ||
      Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!size) return null;
  const bitmap = await createImageBitmap(new Blob(parts, { type: mime }));
  try {
    const pixels = bitmap.width * bitmap.height;
    if (local) {
      if (pixels > 48_000_000) return null;
      return await resizeLocalImage(bitmap);
    }
    if (pixels > MAX_PIXELS) return null;
  } finally { bitmap.close(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return { mime, data: encodeBase64(bytes) };
}

async function resizeLocalImage(bitmap) {
  const scale = Math.min(1, 1600 / bitmap.width, 1200 / bitmap.height);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)));
  const context = canvas.getContext('2d', { alpha: false });
  context.fillStyle = '#17171c';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  if (image.size > MAX_BYTES) return null;
  return { mime: image.type, data: encodeBase64(new Uint8Array(await image.arrayBuffer())) };
}

function encodeBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function packagedNames() {
  try {
    const response = await fetch(chrome.runtime.getURL('cats/index.json'));
    return response.ok ? catFileNames(await response.json()) : [];
  } catch { return []; }
}

async function readLocalImage(localCount) {
  const [packaged, indexed] = await Promise.all([
    packagedNames(),
    chrome.storage.local.get(CAT_FILES_KEY).then(result => catFileNames(result[CAT_FILES_KEY]), () => []),
  ]);
  const files = [...new Set([...packaged, ...indexed])];
  // Keep the historical numbered paths usable before the first popup scan.
  const numbered = Array.from({ length: localCount }, (_, i) => 'cat' + (i + 1) + '.jpg')
    .filter(name => !files.includes(name));
  for (const group of [files, numbered]) {
    while (group.length) {
      const [file] = group.splice(Math.floor(Math.random() * group.length), 1);
      try {
        const url = chrome.runtime.getURL('cats/' + encodeURIComponent(file));
        const image = await readImage(await fetch(url), true);
        if (image) return image;
      } catch {}
    }
  }
  return null;
}

export async function fetchOnlineCat(controller) {
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ONLINE_TIMEOUT);
  try {
    let response;
    try {
      response = await fetch(ONLINE_URL, {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
        redirect: 'error', cache: 'no-store', signal: controller.signal,
      });
    } catch {
      return { status: timedOut ? 'timeout' : controller.signal.aborted ? 'cancelled' : 'network' };
    }
    let image;
    try { image = await readImage(response); }
    catch {}
    if (controller.signal.aborted) return { status: timedOut ? 'timeout' : 'cancelled' };
    return image ? { image: { ...image, online: true } } : { status: 'invalid' };
  } finally { clearTimeout(timeout); }
}

export async function loadCatImage(localCount, authorizeOnline, finishOnline, onlineFirst = false) {
  const first = onlineFirst ? await readAuthorizedOnline(authorizeOnline, finishOnline) : null;
  if (first?.image) return first;
  const local = await readLocalImage(localCount);
  if (local) return { image: { ...local, online: false }, ...(first && { status: first.status }) };
  return first ?? readAuthorizedOnline(authorizeOnline, finishOnline);
}

async function readAuthorizedOnline(authorizeOnline, finishOnline) {
  const { controller, status } = await authorizeOnline();
  if (!controller) return { status };
  try { return await fetchOnlineCat(controller); }
  finally { finishOnline(controller); }
}
