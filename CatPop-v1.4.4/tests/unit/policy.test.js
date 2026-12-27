import { describe, expect, test } from 'vitest';
import manifest from '../../manifest.json' with { type: 'json' };
import '../../config.js';
import {
  authorize, elapsed, injectionDomains, isDue, normalizeReminder, normalizeState, pagePolicy, STORE_KEY,
} from '../../policy.js';

const id = 'catpop';
const popupUrl = 'chrome-extension://catpop/popup.html';
const pageKey = 'a'.repeat(32);
const token = 'c76490ae-3683-4518-9d48-6bc2b662b992';
const exclusions = injectionDomains(manifest);
const whitelist = globalThis.CATPOP.TIMING_WHITELIST;
const panel = { id, url: popupUrl, origin: 'chrome-extension://catpop', documentLifecycle: 'active' };
const content = {
  id, url: 'https://example.com/', origin: 'https://example.com', frameId: 0, documentId: '123',
  documentLifecycle: 'active', tab: { id: 0, windowId: 1 },
};
const allowed = (message, sender) => authorize(message, sender, id, popupUrl, exclusions);
const now = 1_800_000_000_000;
const limit = 600_000;

describe('site policy', () => {
  test.each([
    ['https://DOCS.Google.COM./', '白名单：不计时'],
    ['https://www.overleaf.com/', '白名单：不计时'],
    ['https://scholar.google.co.uk/', '白名单：不计时'],
    ['https://docs.google.com.example.org/', '正在计时'],
    ['https://fake-overleaf.com/', '正在计时'],
    ['https://mail.google.com/', '安全排除：不注入'],
    ['https://example.paypal.com/', '安全排除：不注入'],
    ['https://paypal.com.example.org/', '正在计时'],
    ['chrome://extensions/', '当前页面不支持计时'],
  ])('%s', (url, expected) => expect(pagePolicy(url, exclusions, whitelist)).toBe(expected));
});

describe('message capabilities', () => {
  test('accepts the correct action for each sender', () => {
    expect(allowed({ type: 'setOnline', enabled: true }, panel)).toBe(true);
    expect(allowed({ type: 'setOnlineFirst', enabled: true }, panel)).toBe(true);
    expect(allowed({ type: 'reset' }, panel)).toBe(true);
    expect(allowed({ type: 'beat', pageKey }, content)).toBe(true);
    expect(allowed({ type: 'snooze', pageKey, token }, content)).toBe(true);
    expect(allowed({ type: 'catImage', pageKey, token }, content)).toBe(true);
  });

  test('rejects wrong origin, subframe, inactive document and sensitive site', () => {
    for (const override of [
      { id: 'other' }, { frameId: 1 }, { origin: 'https://other.com' },
      { documentId: undefined }, { documentLifecycle: 'cached' },
      { url: 'https://mail.google.com/', origin: 'https://mail.google.com' },
    ]) {
      expect(allowed({ type: 'beat', pageKey }, { ...content, ...override })).toBe(false);
    }
    expect(allowed({ type: 'reset' }, { ...panel, url: popupUrl + '?other' })).toBe(false);
    expect(allowed({ type: 'reset' }, { ...panel, frameId: 2 })).toBe(false);
  });

  test('rejects unknown actions, malformed payloads and cross-context calls', () => {
    for (const message of [
      null, [], { type: 'reset', pageKey }, { type: 'clientLog', pageKey, message: 'anything' },
      { type: 'snooze', pageKey }, { type: 'catImage', pageKey, token, url: 'https://elsewhere.example' },
    ]) expect(allowed(message, content)).toBe(false);
    expect(allowed({ type: 'setOnline', enabled: 'true' }, panel)).toBe(false);
    expect(allowed({ type: 'setOnlineFirst', enabled: 'true' }, panel)).toBe(false);
    expect(allowed({ type: 'setOnlineFirst', enabled: true }, content)).toBe(false);
    expect(allowed({ type: 'beat', pageKey }, panel)).toBe(false);
  });
});

describe('storage and elapsed time', () => {
  test('migrates numeric legacy values and keeps legitimate v1.3.1 state', () => {
    const legacy = normalizeState({ doom_t: '125', snooze_until: now + 1000 }, limit, now, limit);
    expect(legacy).toMatchObject({ ms: 125_000, snoozeUntil: now + 1000, onlineImages: false });
    const next = normalizeState({
      [STORE_KEY]: { ms: 4500, paused: true, dismissSeq: 4, onlineImages: true, lastBeat: now,
        logs: [{ time: now, level: 'error', message: '旧日志' }] },
    }, limit, now, limit);
    expect(next).toMatchObject({ ms: 4500, paused: true, dismissSeq: 4, onlineImages: false,
      logs: [{ time: now, level: 'error', message: '旧日志' }] });
    expect(next).not.toHaveProperty('lastBeat');
  });

  test('migrates existing online users to local-first and keeps explicit preferences', () => {
    const stored = { [STORE_KEY]: { version: 1, onlineImages: true } };
    expect(normalizeState(stored, limit, now, limit)).toMatchObject({ onlineImages: true, onlineFirst: false });
    stored[STORE_KEY].onlineFirst = true;
    expect(normalizeState(stored, limit, now, limit)).toMatchObject({ onlineFirst: true });
  });

  test('bounds damaged fields and limits old logs', () => {
    const logs = Array.from({ length: 200 }, () => ({ time: now, level: 'warn', message: 'x'.repeat(180) }));
    const next = normalizeState({
      [STORE_KEY]: { ms: Infinity, paused: 'false', snoozeUntil: now * 2, dismissSeq: -2,
        reason: {}, reported: 99, logs: [...logs, null, { time: Infinity, message: 'bad' }] },
      doom_t: 6,
    }, limit, now, limit);
    expect(next).toMatchObject({ ms: 6000, snoozeUntil: now + limit, dismissSeq: 0, paused: false, reported: 0 });
    expect(next.logs).toHaveLength(158);
    expect(next.logs[0]).toEqual({ time: now, level: 'info', message: 'x'.repeat(140) });
  });

  test('rejects old reminder generations and skips duplicate or long gaps', () => {
    const reminder = { token, pageKey, dismissSeq: 2, tabId: 1, windowId: 1, manual: true, imageRequested: false };
    expect(normalizeReminder(reminder, 2)).toEqual(reminder);
    expect(normalizeReminder(reminder, 3)).toBeNull();
    expect(elapsed(0, now)).toBe(0);
    expect(elapsed(now, now)).toBe(0);
    expect(elapsed(now + 500, now)).toBe(0);
    expect(elapsed(now - 50_000, now)).toBe(0);
    expect(elapsed(now - 1000, now)).toBe(1000);
    expect(isDue({ ms: limit, snoozeUntil: now + 1, paused: false }, limit, now)).toBe(false);
    expect(isDue({ ms: limit, snoozeUntil: now, paused: false }, limit, now)).toBe(true);
  });
});
