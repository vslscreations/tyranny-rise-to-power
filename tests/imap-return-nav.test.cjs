// Phase 2E: context-aware building navigation (imap/imap-return.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createReturnNav } = require('../imap/imap-return.js');

function harness() {
  const log = [];
  const env = { user: 'user-a', button: false };
  const nav = createReturnNav({
    currentUser: () => env.user,
    showButton: () => { env.button = true; },
    hideButton: () => { env.button = false; },
    closeApps: () => { log.push('returnHome'); nav.clear(); }, // the phone's returnHome() also clears
    openIMap: () => log.push('openIMap'),
  });
  return { nav, env, log };
}

test('an app opened from an iMap building shows Return to iMap', () => {
  const { nav, env } = harness();
  nav.noteAppOpened('store', 'imap');
  assert.equal(env.button, true);
  assert.deepEqual(nav.context(), { appId: 'store', user: 'user-a' });
});

test('an app opened from the phone never shows it', () => {
  const { nav, env } = harness();
  nav.noteAppOpened('store', undefined);
  nav.noteAppOpened('social', 'phone');
  assert.equal(env.button, false);
  assert.equal(nav.isActive(), false);
});

test('returning closes the app through the phone and reopens iMap exactly once', () => {
  const { nav, env, log } = harness();
  nav.noteAppOpened('lucky7', 'imap');
  assert.equal(nav.returnToIMap(), true);
  assert.deepEqual(log, ['returnHome', 'openIMap']);
  assert.equal(env.button, false);
  assert.equal(nav.returnToIMap(), false, 'a second press does nothing');
  assert.deepEqual(log, ['returnHome', 'openIMap']);
});

test('Home (returnHome) clears the context, so a later phone open shows no button', () => {
  const { nav, env } = harness();
  nav.noteAppOpened('moneytree', 'imap');
  nav.clear(); // returnHome()
  nav.noteAppOpened('moneytree');
  assert.equal(env.button, false);
});

test('in-app links keep the visit; the button stays', () => {
  const { nav, env } = harness();
  nav.noteAppOpened('social', 'imap');
  nav.noteAppOpened('messages');
  assert.equal(env.button, true);
  assert.equal(nav.context().appId, 'messages');
});

test('sign-out and account switches drop the context', () => {
  const { nav, env, log } = harness();
  nav.noteAppOpened('voting', 'imap');
  env.user = null; // signed out
  nav.sync();
  assert.equal(env.button, false);
  assert.equal(nav.returnToIMap(), false);
  nav.noteAppOpened('voting', 'imap');
  env.user = 'user-b'; // another account signed in
  assert.equal(nav.isActive(), false);
  assert.equal(nav.returnToIMap(), false);
  assert.deepEqual(log, []);
});

test('works for every functional iMap building', () => {
  const imap = require('../imap/imap.js');
  const apps = Object.values(imap.GEO.LOCATIONS).filter((l) => l.appId && !l.locked).map((l) => l.appId).sort();
  assert.deepEqual(apps, ['localnews', 'lucky7', 'moneytree', 'social', 'stockmarket', 'store', 'voting']);
  for (const appId of apps) {
    const { nav, env, log } = harness();
    nav.noteAppOpened(appId, 'imap');
    assert.equal(env.button, true, appId);
    assert.equal(nav.returnToIMap(), true, appId);
    assert.deepEqual(log, ['returnHome', 'openIMap'], appId);
  }
});
