/* CatPop v1.4.4 — 唯一计时来源与内部消息授权。 */
import './config.js';
import {
  authorize, elapsed, IMAGE_ORIGIN, injectionDomains, isDue, isPanel, MAX_GAP,
  normalizeReminder, normalizeState, pagePolicy, REMINDER_KEY, SAVE_INTERVAL, STORE_KEY,
} from './policy.js';
import { loadCatImage, onlineImageHints } from './images.js';

const C = globalThis.CATPOP;
const LIMIT = C.THRESHOLD * 1000;
const SNOOZE_MS = C.SNOOZE * 1000;
const EXCLUDED = injectionDomains(chrome.runtime.getManifest());
const popupUrl = chrome.runtime.getURL('popup.html');
const rejected = { ok: false, error: '操作未获授权或提醒已失效。' };
const onlinePermission = { origins: [IMAGE_ORIGIN] };
const permissionsGranted = () => chrome.permissions.contains(onlinePermission);
let state, reminder, lastBeat = 0, lastTab, lastPageKey;
let queue = Promise.resolve(), dirty = false, lastSaved = 0;
let panelPort, panelUntil = 0, remoteRequest;

function serial(fn) {
  const task = queue.then(fn);
  queue = task.catch(error => console.error('[CatPop] 后台异常', error));
  return task;
}

async function init() {
  if (state) return;
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const stored = await chrome.storage.local.get([STORE_KEY, 'doom_t', 'snooze_until']);
  const session = await chrome.storage.session.get(REMINDER_KEY);
  const now = Date.now();
  const next = normalizeState(stored, LIMIT, now, SNOOZE_MS);
  if (next.onlineImages && !await permissionsGranted()) next.onlineImages = false;
  reminder = normalizeReminder(session[REMINDER_KEY], next.dismissSeq);
  state = next;
  lastSaved = now;
  dirty = JSON.stringify(stored[STORE_KEY]) !== JSON.stringify(next);
}

function log(message, level = 'info') {
  state.logs = [...state.logs.slice(-159), { time: Date.now(), level, message }];
  dirty = true;
}

function reason(value) {
  if (state.reason === value) return;
  state.reason = value;
  log(value);
}

function stopClock(value) {
  lastBeat = 0;
  lastTab = undefined;
  lastPageKey = undefined;
  if (value) reason(value);
}

async function checkpoint(force = false) {
  const now = Date.now();
  if (!dirty || (!force && now >= lastSaved && now - lastSaved < SAVE_INTERVAL)) return;
  await chrome.storage.local.set({ [STORE_KEY]: state });
  dirty = false;
  lastSaved = now;
}

async function activeTab(allowPanel = true) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return { reason: '没有活动标签页' };
  let window;
  try { window = await chrome.windows.get(tab.windowId); }
  catch { return { tab, reason: '浏览器窗口已关闭' }; }
  if (window.state === 'minimized') {
    return { tab, reason: '浏览器不在前台' };
  }
  const reason = pagePolicy(tab.url, EXCLUDED, C.TIMING_WHITELIST);
  if (window.focused || (allowPanel && Date.now() < panelUntil)) return { tab, reason };

  // Some browser UI transitions leave the window API reporting it unfocused.
  // Ask the active top-level content script for its own visibility and focus.
  if (!supportsReminder({ reason }) || !(await identify(tab))?.focused) {
    return { tab, reason: '浏览器不在前台' };
  }
  const [latest] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return sameTab(tab, latest) ? { tab, reason } : { reason: '等待网页连接' };
}

const supportsReminder = current => ['正在计时', '白名单：不计时'].includes(current.reason);
const sameTab = (a, b) => a && b && a.id === b.id && a.windowId === b.windowId && a.url === b.url;
const senderInTab = (sender, tab) => sameTab({ ...sender.tab, url: sender.url }, tab);

async function identify(tab, documentId) {
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'pingCat' },
      documentId ? { documentId, frameId: 0 } : { frameId: 0 });
    if (result?.ok && typeof result.pageKey === 'string' && /^[0-9a-f]{32}$/.test(result.pageKey)) {
      return { pageKey: result.pageKey, focused: result.focused === true };
    }
  } catch {}
  return null;
}

function snapshot(clockReason = state.reason) {
  const now = Date.now();
  let status = clockReason;
  if (state.paused) status = '已手动暂停';
  else if (state.snoozeUntil > now) status = '稍后提醒';
  else if (state.ms >= LIMIT) status = '猫咪提醒待处理';
  else if (status === '正在计时' && now - lastBeat > MAX_GAP) status = '等待网页连接（请刷新）';
  return {
    ok: true, ms: state.ms, threshold: C.THRESHOLD, paused: state.paused,
    snoozeUntil: state.snoozeUntil, status, logs: state.logs, onlineImages: state.onlineImages,
    onlineFirst: state.onlineFirst,
  };
}

async function tick(tabId, pageKey, now) {
  const expired = state.snoozeUntil > 0 && state.snoozeUntil <= now;
  if (expired) {
    state.snoozeUntil = 0;
    log('稍后提醒结束');
  }
  const wasDue = isDue(state, LIMIT, now);
  if (state.paused || state.snoozeUntil > now) {
    stopClock(state.paused ? '已手动暂停' : '稍后提醒');
  } else if (wasDue) {
    stopClock('猫咪提醒待处理');
  } else {
    const delta = lastTab === tabId && lastPageKey === pageKey ? elapsed(lastBeat, now) : 0;
    if (delta) {
      state.ms = Math.min(LIMIT, state.ms + delta);
      dirty = true;
    }
    lastBeat = now;
    lastTab = tabId;
    lastPageKey = pageKey;
    reason('正在计时');
    const bucket = Math.floor(state.ms / 30_000);
    if (bucket > state.reported) {
      state.reported = bucket;
      log('累计 ' + Math.floor(state.ms / 1000) + ' / ' + C.THRESHOLD + ' 秒');
    }
    if (state.ms >= LIMIT) {
      stopClock('猫咪提醒待处理');
      log('时间到，自动召唤猫咪');
    }
  }
  await checkpoint(expired || (!wasDue && isDue(state, LIMIT, now)));
}

function reminderFor(tab, pageKey) {
  if (reminder && reminder.pageKey === pageKey && reminder.tabId === tab.id &&
      reminder.windowId === tab.windowId && reminder.dismissSeq === state.dismissSeq) return reminder;
  return null;
}

async function grantReminder(tab, pageKey, manual) {
  const existing = reminderFor(tab, pageKey);
  if (existing && !manual) return existing;
  const next = {
    token: crypto.randomUUID(), tabId: tab.id, windowId: tab.windowId,
    pageKey, manual, dismissSeq: state.dismissSeq, imageRequested: false,
  };
  await chrome.storage.session.set({ [REMINDER_KEY]: next });
  remoteRequest?.abort();
  reminder = next;
  return reminder;
}

async function showInTab(tab, pageKey, manual) {
  const grant = await grantReminder(tab, pageKey, manual);
  try {
    const result = await chrome.tabs.sendMessage(tab.id,
      { type: 'showCat', pageKey, token: grant.token, manual }, { frameId: 0 });
    return result?.ok === true;
  } catch { return false; }
}

async function validateReminder(message, sender) {
  const current = await activeTab(message.type === 'catImage');
  if (!supportsReminder(current) || !senderInTab(sender, current.tab)) return null;
  const grant = reminderFor(current.tab, message.pageKey);
  if (!grant || grant.token !== message.token || (!grant.manual &&
      (current.reason !== '正在计时' || !isDue(state, LIMIT, Date.now())))) return null;
  if ((await identify(current.tab, sender.documentId))?.pageKey !== message.pageKey) return null;
  const latest = await activeTab(message.type === 'catImage');
  return latest.reason === current.reason && sameTab(current.tab, latest.tab) ? grant : null;
}

async function heartbeat(message, sender) {
  const current = await activeTab();
  if (!supportsReminder(current) || !senderInTab(sender, current.tab)) {
    if (current.tab?.id === lastTab && lastTab === sender.tab.id && !supportsReminder(current)) {
      stopClock(current.reason);
      await checkpoint(true);
    }
    return { ok: true, inactive: true };
  }
  let grant = reminderFor(current.tab, message.pageKey);
  if (current.reason === '正在计时') {
    if (lastTab !== undefined && (lastTab !== current.tab.id || lastPageKey !== message.pageKey)) {
      stopClock();
      await checkpoint(true);
    }
    await tick(current.tab.id, message.pageKey, Date.now());
    if (isDue(state, LIMIT, Date.now())) grant = await grantReminder(current.tab, message.pageKey, false);
  }
  return { ok: true, token: grant?.manual || current.reason === '正在计时' ? grant?.token ?? null : null };
}

async function status(message, sender) {
  const toolbarPanel = !sender.tab && panelPort && panelPort.sender.documentId === sender.documentId;
  if (toolbarPanel) panelUntil = message.panelVisible ? Date.now() + MAX_GAP : 0;
  const current = await activeTab();
  if (current.reason !== '正在计时') {
    stopClock(current.reason);
    await checkpoint(true);
  } else if (toolbarPanel && message.panelVisible) {
    const key = (await identify(current.tab))?.pageKey;
    const latest = await activeTab();
    if (key && latest.reason === '正在计时' && sameTab(current.tab, latest.tab)) {
      await tick(current.tab.id, key, Date.now());
      if (isDue(state, LIMIT, Date.now())) await showInTab(current.tab, key, false);
    } else {
      stopClock('等待网页连接（请刷新）');
      await checkpoint(true);
    }
  }
  return snapshot(current.reason === '正在计时' ? state.reason : current.reason);
}

async function changeState(type, enabled) {
  const previous = { ...state };
  const wasDirty = dirty;
  const dismiss = ['reset', 'dismissReminder', 'snooze', 'togglePause'].includes(type);
  if (type === 'setOnline') {
    if (enabled && !await permissionsGranted()) return rejected;
    state.onlineImages = enabled;
    if (!enabled) remoteRequest?.abort();
    log(enabled ? '已启用在线备用猫图' : '已关闭在线备用猫图');
  } else if (type === 'setOnlineFirst') {
    if (!state.onlineImages) return rejected;
    state.onlineFirst = enabled;
    log(enabled ? '猫图来源已设为在线优先' : '猫图来源已设为本地优先');
  } else if (type === 'clearLogs') {
    state.logs = [];
    dirty = true;
  } else {
    state.dismissSeq = (state.dismissSeq + 1) % Number.MAX_SAFE_INTEGER;
    if (type === 'togglePause') {
      state.paused = !state.paused;
      stopClock(state.paused ? '已手动暂停' : '等待网页连接');
    } else if (type === 'snooze') {
      state.snoozeUntil = Date.now() + SNOOZE_MS;
      stopClock('稍后提醒');
      log('延迟 ' + C.SNOOZE + ' 秒提醒（保留累计时间）');
    } else {
      state.ms = 0;
      state.snoozeUntil = 0;
      state.reported = -1;
      stopClock('计时已清零');
      log('用户清零');
    }
    dirty = true;
  }
  try { await checkpoint(true); }
  catch (error) {
    state = previous;
    dirty = wasDirty;
    throw error;
  }
  if (dismiss) {
    reminder = null;
    remoteRequest?.abort();
    await chrome.storage.session.remove(REMINDER_KEY).catch(() => {});
  }
  return snapshot();
}

async function handle(message, sender) {
  await init();
  const { type } = message;
  if (type === 'beat') return heartbeat(message, sender);
  if (type === 'inactive') {
    if (lastTab === sender.tab.id && lastPageKey === message.pageKey) {
      stopClock('等待网页连接');
      await checkpoint(true);
    }
    return { ok: true };
  }
  if (type === 'status') return status(message, sender);
  if (type === 'summon') {
    const current = await activeTab();
    if (!supportsReminder(current)) {
      return { ok: false, error: current.reason + '。请切到可显示猫咪的前台普通网页。' };
    }
    const key = (await identify(current.tab))?.pageKey;
    const latest = await activeTab();
    if (!key || !supportsReminder(latest) || !sameTab(current.tab, latest.tab) ||
        !await showInTab(current.tab, key, true)) {
      return { ok: false, error: '网页脚本未连接，请刷新当前网页后重试。' };
    }
    log('手动召唤猫咪（不改变累计时间）');
    await checkpoint(true);
    return { ok: true };
  }
  if (['dismissReminder', 'snooze', 'catImage'].includes(type)) {
    const grant = await validateReminder(message, sender);
    if (!grant) {
      const pending = reminderFor(sender.tab, message.pageKey);
      if (type === 'catImage' && pending?.token === message.token && !pending.imageRequested) {
        return { ok: false, retry: true };
      }
      return rejected;
    }
    if (type === 'catImage') {
      if (grant.imageRequested) return rejected;
      await chrome.storage.session.set({ [REMINDER_KEY]: { ...grant, imageRequested: true } });
      grant.imageRequested = true;
      return { grant };
    }
  }
  return changeState(type, message.enabled);
}

async function imageReply(message, sender, { grant, ...result }) {
  if (!grant) return result;
  const { image, status } = await loadCatImage(C.LOCAL_MAX, async () => serial(async () => {
    if (reminder !== grant) return { status: 'cancelled' };
    if (!state.onlineImages) return { status: 'offline' };
    if (!await permissionsGranted()) return { status: 'permission' };
    if (!await validateReminder(message, sender)) return { status: 'inactive' };
    const controller = new AbortController();
    remoteRequest = controller;
    return { controller };
  }), controller => {
    if (remoteRequest === controller) remoteRequest = undefined;
  }, state.onlineImages && state.onlineFirst);
  if (reminder !== grant || (image?.online && !state.onlineImages)) return rejected;
  if (!image && status === 'inactive') {
    // Let the visible reminder retry after a toolbar focus transition.
    return serial(async () => {
      if (reminder !== grant) return rejected;
      await chrome.storage.session.set({ [REMINDER_KEY]: { ...grant, imageRequested: false } });
      grant.imageRequested = false;
      return { ok: true, retry: true, hint: onlineImageHints.inactive };
    });
  }
  return { ok: true, image, hint: image && status ? '在线图未能加载，已显示本地图。' : onlineImageHints[status] };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!authorize(message, sender, chrome.runtime.id, popupUrl, EXCLUDED)) {
    reply(rejected);
    return false;
  }
  serial(() => handle(message, sender))
    .then(result => message.type === 'catImage' ? imageReply(message, sender, result) : result)
    .then(reply, () => reply({ ok: false, error: 'CatPop 操作失败，请重试。' }));
  return true;
});

function checkActivity(transition) {
  return serial(async () => {
    await init();
    const current = await activeTab();
    if (transition || current.reason !== '正在计时' ||
        (lastTab !== undefined && lastTab !== current.tab.id)) {
      const why = state.paused ? '已手动暂停' :
        state.snoozeUntil > Date.now() ? '稍后提醒' : current.reason;
      stopClock(why);
      await checkpoint(true);
    }
  });
}

chrome.runtime.onConnect.addListener(port => {
  // Chromium can omit documentId for a toolbar popup. The extension origin,
  // exact popup URL and lack of a sender tab still identify that view.
  if (port.name !== 'catpop-panel' || !isPanel(port.sender ?? {}, chrome.runtime.id, popupUrl) ||
      port.sender.tab) return;
  panelUntil = 0;
  panelPort = port;
  port.onDisconnect.addListener(() => {
    if (panelPort !== port) return;
    panelPort = undefined;
    panelUntil = 0;
    void checkActivity(false);
  });
});
chrome.tabs.onActivated.addListener(() => void checkActivity(true));
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (tab.active && (change.status === 'loading' || change.url)) void checkActivity(true);
});
chrome.windows.onFocusChanged.addListener(() => void checkActivity(false));
chrome.runtime.onInstalled.addListener(() => void serial(async () => {
  await init();
  await checkpoint(true);
}));
chrome.permissions.onRemoved.addListener(permissions => {
  if (!permissions.origins?.includes(IMAGE_ORIGIN)) return;
  remoteRequest?.abort();
  void serial(async () => {
    await init();
    if (state.onlineImages && !await permissionsGranted()) await changeState('setOnline', false);
  });
});
