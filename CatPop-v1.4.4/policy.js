export const STORE_KEY = 'catpop_v13';
export const REMINDER_KEY = 'catpop_reminder';
export const IMAGE_ORIGIN = 'https://cataas.com/*';
export const MAX_GAP = 2500;
export const SAVE_INTERVAL = 10_000;
const MAX_LOGS = 160;
const MAX_DATE = 8_640_000_000_000_000;

const panelActions = new Set(['status', 'togglePause', 'clearLogs', 'setOnline', 'setOnlineFirst', 'reset', 'summon']);
const contentActions = new Set(['beat', 'inactive', 'dismissReminder', 'snooze', 'catImage']);
const tokenActions = new Set(['dismissReminder', 'snooze', 'catImage']);
const activityReasons = new Set([
  '等待网页连接', '等待网页连接（请刷新）', '没有活动标签页', '浏览器窗口已关闭',
  '浏览器不在前台', '当前页面不支持计时', '安全排除：不注入', '白名单：不计时',
  '正在计时', '已手动暂停', '稍后提醒', '猫咪提醒待处理', '计时已清零',
]);

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bounded = (value, min, max, fallback = min) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, Math.trunc(value))) : fallback;
const legacyNumber = value => typeof value === 'string' && value.length <= 24 && value.trim()
  ? Number(value) : value;
const isIdentifier = value => Number.isSafeInteger(value) && value >= 0;
const isPageKey = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
export const isReminderToken = value => typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

export function webUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function matchDomain(hostname, domain) {
  if (typeof domain !== 'string') return false;
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const expected = domain.toLowerCase().replace(/\.$/, '');
  return expected.includes('.') && (host === expected || host.endsWith('.' + expected));
}

export function injectionDomains(manifest) {
  return (manifest.content_scripts?.[0]?.exclude_matches ?? [])
    .map(pattern => /^\*:\/\/\*\.([a-z0-9.-]+)\/\*$/.exec(pattern)?.[1])
    .filter(Boolean);
}

export function pagePolicy(value, excluded, whitelist) {
  const url = webUrl(value);
  if (!url) return '当前页面不支持计时';
  if (excluded.some(domain => matchDomain(url.hostname, domain))) return '安全排除：不注入';
  if (whitelist.some(domain => matchDomain(url.hostname, domain))) return '白名单：不计时';
  return '正在计时';
}

export function isPanel(sender, extensionId, popupUrl) {
  return sender.id === extensionId && (sender.frameId === undefined || sender.frameId === 0) &&
    sender.url === popupUrl && sender.origin === popupUrl.slice(0, popupUrl.lastIndexOf('/')) &&
    (!sender.documentLifecycle || sender.documentLifecycle === 'active');
}

export function authorize(message, sender, extensionId, popupUrl, excluded) {
  if (!record(message) || sender.id !== extensionId) return false;
  const { type } = message;
  if (isPanel(sender, extensionId, popupUrl)) {
    if (!panelActions.has(type)) return false;
    if (type === 'status') return Object.keys(message).length === 2 && typeof message.panelVisible === 'boolean';
    if (type === 'setOnline' || type === 'setOnlineFirst') {
      return Object.keys(message).length === 2 && typeof message.enabled === 'boolean';
    }
    return Object.keys(message).length === 1;
  }
  const url = webUrl(sender.url);
  if (!url || sender.origin !== url.origin || sender.frameId !== 0 ||
      sender.documentLifecycle !== 'active' || typeof sender.documentId !== 'string' ||
      !sender.documentId || !isIdentifier(sender.tab?.id) || !isIdentifier(sender.tab?.windowId) ||
      excluded.some(domain => matchDomain(url.hostname, domain)) ||
      !contentActions.has(type) || !isPageKey(message.pageKey)) return false;
  return tokenActions.has(type)
    ? Object.keys(message).length === 3 && isReminderToken(message.token)
    : Object.keys(message).length === 2;
}

export function normalizeState(stored, limit, now, snoozeMs) {
  const old = record(stored[STORE_KEY]) ? stored[STORE_KEY] : {};
  const legacyMs = bounded(legacyNumber(stored.doom_t), 0, limit / 1000) * 1000;
  const legacySnooze = bounded(legacyNumber(stored.snooze_until), 0, now + snoozeMs);
  const ms = bounded(old.ms, 0, limit, legacyMs);
  const snoozeUntil = bounded(old.snoozeUntil, 0, now + snoozeMs, legacySnooze);
  const logs = Array.isArray(old.logs) ? old.logs.slice(-MAX_LOGS).filter(entry =>
    record(entry) && Number.isSafeInteger(entry.time) && entry.time >= 0 && entry.time <= MAX_DATE &&
      typeof entry.message === 'string' && entry.message.trim()
  ).map(entry => ({
    time: entry.time, level: entry.level === 'error' ? 'error' : 'info',
    message: entry.message.slice(0, 140),
  })) : [];
  return {
    version: 1, ms, snoozeUntil: snoozeUntil > now ? snoozeUntil : 0,
    paused: old.paused === true,
    dismissSeq: bounded(old.dismissSeq, 0, Number.MAX_SAFE_INTEGER - 1),
    reason: activityReasons.has(old.reason) ? old.reason : '等待网页连接',
    logs, reported: bounded(old.reported, -1, Math.floor(ms / 30_000), Math.floor(ms / 30_000)),
    onlineImages: old.version === 1 && old.onlineImages === true,
    onlineFirst: old.version === 1 && old.onlineFirst === true,
  };
}

export function normalizeReminder(value, dismissSeq) {
  if (!record(value) || !isReminderToken(value.token) || !isPageKey(value.pageKey) ||
      !isIdentifier(value.tabId) || !isIdentifier(value.windowId) ||
      value.dismissSeq !== dismissSeq || typeof value.manual !== 'boolean' ||
      typeof value.imageRequested !== 'boolean') return null;
  return value;
}

export function isDue(state, limit, now) {
  return !state.paused && state.snoozeUntil <= now && state.ms >= limit;
}

export function elapsed(lastBeat, now) {
  const delta = now - lastBeat;
  return lastBeat && delta > 0 && delta <= MAX_GAP ? delta : 0;
}
