// Run against the unmodified v1.3.1 tree with node --test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = process.env.CATPOP_BASELINE_DIR ||
  path.resolve(__dirname, '../../CatPop-v1.3.1/CatPop-v1.3.1');

function start(initial = {}) {
  let now = 1_800_000_000_000;
  let tab = { id: 1, windowId: 1, url: 'https://example.com/' };
  let focused = true;
  let listener;
  let storage = structuredClone(initial);
  let writes = 0;
  let shows = 0;
  const event = { addListener() {} };
  const panelUrl = 'chrome-extension://catpop/popup.html';
  const chrome = {
    runtime: {
      getURL: () => panelUrl,
      onMessage: { addListener(fn) { listener = fn; } },
      onConnect: event,
      onInstalled: event,
    },
    storage: { local: {
      get: async () => structuredClone(storage),
      set: async data => { writes++; Object.assign(storage, structuredClone(data)); },
    } },
    tabs: {
      query: async () => [tab],
      sendMessage: async (_id, msg) => {
        if (msg.type === 'showCat') shows++;
        return { ok: true };
      },
      onActivated: event,
      onUpdated: event,
    },
    windows: { get: async () => ({ focused, state: 'normal' }), onFocusChanged: event },
  };
  const context = vm.createContext({ chrome, URL, Date: { now: () => now }, console: { log() {}, error() {} } });
  const run = file => vm.runInContext(fs.readFileSync(path.join(source, file), 'utf8'), context, { filename: file });
  context.importScripts = run;
  run('background.js');
  const dispatch = (msg, sender) => new Promise(resolve => listener(msg, sender, resolve));
  return {
    beat: (override = {}) => dispatch({ type: 'beat' }, { tab, frameId: 0, ...override }),
    panel: (type, extra = {}) => dispatch({ type, ...extra }, { url: panelUrl }),
    content: type => dispatch({ type }, { tab, frameId: 0 }),
    advance: ms => { now += ms; },
    url: url => { tab = { ...tab, url }; },
    tab: id => { tab = { ...tab, id }; },
    focus: value => { focused = value; },
    stats: () => ({ writes, shows, storage }),
  };
}

test('accumulates elapsed time globally, ignores iframe and background heartbeats', async () => {
  const app = start();
  await app.beat();
  app.advance(1000);
  assert.equal((await app.beat({ frameId: 1 })).ok, false);
  await app.beat({ tab: { id: 2 } });
  app.tab(2);
  await app.beat();
  assert.equal(app.stats().writes, 2);
  assert.equal((await app.panel('status')).ms, 1000);
  assert.equal(app.stats().writes, 3);
});

test('panel and page share a clock, whitelist and long gaps stop accumulation', async () => {
  const app = start();
  await app.beat();
  app.advance(1000);
  assert.equal((await app.panel('status', { panelVisible: true })).ms, 1000);
  await app.beat();
  app.url('https://docs.google.com/');
  await app.beat();
  app.url('https://example.com/');
  app.advance(60_000);
  await app.beat();
  assert.equal((await app.panel('status')).ms, 1000);
});

test('legacy timer migration, automatic reminder, snooze, reset and manual summon', async () => {
  const app = start({ doom_t: 599 });
  assert.equal((await app.beat()).show, false);
  app.advance(1000);
  assert.equal((await app.beat()).show, true);
  assert.equal((await app.content('snooze')).ms, 600_000);
  assert.equal((await app.beat()).show, false);
  assert.equal((await app.panel('summon')).ok, true);
  assert.equal(app.stats().shows, 1);
  assert.equal((await app.panel('status')).ms, 600_000);
  app.advance(600_000);
  assert.equal((await app.beat()).show, true);
  assert.equal((await app.panel('reset')).ms, 0);
});

test('manual pause and window focus prevent accumulation', async () => {
  const app = start();
  assert.equal((await app.panel('togglePause')).paused, true);
  await app.beat();
  app.advance(1000);
  await app.beat();
  assert.equal((await app.panel('status')).ms, 0);
  assert.equal((await app.panel('togglePause')).paused, false);
  await app.beat();
  app.focus(false);
  app.advance(1000);
  await app.beat();
  assert.equal((await app.panel('status')).ms, 0);
});
