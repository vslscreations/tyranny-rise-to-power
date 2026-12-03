// Pre-beta Phase 1: iMap tutorial, Tips & Tricks carousel, owner tips form, iMap-as-home wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../imap/imap-tutorial.js');
const C = require('../imap/imap-tips.js');
const A = require('../admin/imap-admin-tips.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('tutorial: nine cards in the approved order, with the approved text and targets', () => {
  assert.deepEqual(T.CARDS.map((c) => c.title), ['Welcome to Tyranny', 'This Is You', 'Starting From Nothing', 'Opportunity Is Everywhere',
    'You Are Not Alone', 'Build Your Future', 'Money. Assets. Power.', 'Race to $1,000,000', 'Your Journey Starts Now']);
  assert.deepEqual(T.CARDS.map((c) => c.target), ['city', 'you', 'phone', 'walk', 'peer', 'store', 'tower', 'race', null]);
  assert.equal(T.CARDS[4].fallbackTarget, 'people');
  assert.match(T.CARDS[4].fallbackNote, /Nobody else/);
  assert.equal(T.CARDS[0].text[0], 'A city of opportunity, ambition and power. Your story begins here.');
  assert.equal(T.CARDS[3].text[0], 'Not sure how to make money? Go for a walk. Every step through this city could lead to a new opportunity, reward or unexpected consequence.');
  assert.deepEqual(T.CARDS[7].text, ['During beta, the first eligible citizen to save $1,000,000 will earn the presidency and replace the sitting president.',
    'If nobody reaches the target before launch, the richest eligible citizen will win.', 'No election necessary.',
    'Presidential powers and responsibilities will be revealed at a later date.']);
  assert.ok(T.CARDS[8].final);
  assert.equal(new Set(T.CARDS.map((c) => c.id)).size, 9);
});

test('tutorial: versioned delivery, resume and established-citizen wording', () => {
  assert.equal(T.KEY, 'imap-intro'); assert.equal(T.VERSION, 1);
  assert.equal(T.shouldAutoStart(null), true);
  assert.equal(T.shouldAutoStart({ completed_version: 0 }), true);
  assert.equal(T.shouldAutoStart({ completed_version: 1 }), false);
  assert.equal(T.resumeIndex({ started_version: 1, last_card: 'build-future' }), 5);
  assert.equal(T.resumeIndex({ started_version: 1, last_card: 'nonsense' }), 0);
  assert.equal(T.resumeIndex({ started_version: 0, last_card: 'race' }), 0);
  assert.match(T.cardText(T.CARDS[0], true)[0], /continues/);
  assert.match(T.cardText(T.CARDS[0], false)[0], /begins here/);
  assert.equal(T.cardText(T.CARDS[1], true), T.CARDS[1].text);    // no alt → same text
  assert.equal(T.cardPlacement(null, 800), 'center');
  assert.equal(T.cardPlacement({ top: 700, height: 50 }, 800), 'top');
  assert.equal(T.cardPlacement({ top: 100, height: 50 }, 800), 'bottom');
  assert.equal(T.usableRect({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }, 400, 800), null);
  assert.equal(T.usableRect({ left: 500, top: 0, right: 540, bottom: 20, width: 40, height: 20 }, 400, 800), null);
  assert.ok(T.usableRect({ left: 10, top: 10, right: 50, bottom: 30, width: 40, height: 20 }, 400, 800));
});

test('tutorial never grants anything: no winner/presidency/reward RPCs in the module', () => {
  const src = read('imap/imap-tutorial.js');
  const rpcs = [...src.matchAll(/'(imap_[a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(rpcs)].sort(), ['imap_tutorial_record', 'imap_tutorial_state']);
  assert.doesNotMatch(src, /imap_take_step|store_purchase|_claim|winner_determination/);
});

test('tips carousel helpers: normalize, wrap-around, swipe threshold', () => {
  assert.deepEqual(C.normalizeTips([{ id: 1, title: ' A ', body: ' b ' }, { title: '', body: 'x' }, null, { title: 'x' }]), [{ id: '1', title: 'A', body: 'b' }]);
  assert.deepEqual(C.normalizeTips('nope'), []);
  assert.equal(C.step(0, -1, 5), 4); assert.equal(C.step(4, 1, 5), 0); assert.equal(C.step(0, 1, 0), 0);
  assert.equal(C.swipeDelta(-60, 5), 1); assert.equal(C.swipeDelta(60, 5), -1);
  assert.equal(C.swipeDelta(-20, 0), 0); assert.equal(C.swipeDelta(-50, 60), 0);   // vertical gestures are not swipes
  assert.ok(C.IDLE_AFTER_USE_MS >= 20000);
  assert.doesNotMatch(read('imap/imap-tips.js'), /innerHTML = (?!['`])/);           // only the static shell uses innerHTML
});

test('owner tips form: validates plain text and builds audited requests', () => {
  assert.deepEqual(A.tipSaveArgs(null, { title: ' Store ', body: ' Buy it. ', enabled: true }, 'Add tip', 'r1'),
    { p_id: null, p_revision: null, p_title: 'Store', p_body: 'Buy it.', p_enabled: true, p_archived: false, p_reason: 'Add tip', p_request_id: 'r1' });
  assert.equal(A.tipSaveArgs({ id: 'x', revision: 4 }, { title: 't', body: 'b', enabled: false, archived: true }, 'r', 'q').p_revision, 4);
  assert.throws(() => A.tipValues({ title: '<script>', body: 'x' }), /plain text/);
  assert.throws(() => A.tipValues({ title: '', body: 'x' }), /title/);
  assert.throws(() => A.tipValues({ title: 'x', body: 'y'.repeat(241) }), /tip text/);
  assert.deepEqual(A.moveOrder(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(A.moveOrder(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
});

test('iMap is home: sign-in opens iMap once, Home returns to iMap, Phone still opens the phone', () => {
  const app = read('app.js'), imap = read('imap/imap.js'), html = read('index.html');
  assert.match(app, /window\.TyrannyLiveBalance\?\.start\(profileState\.citizen\);\n(?:\s+try \{ performance\.mark\('tyr:profile'\); \} catch \{[^}]*\}\n)?\s+openIMapAfterSignIn\(\);/);
  assert.match(app, /if \(!id \|\| autoIMapOpenedFor === id\) return;/);
  assert.match(app, /getElementById\('floatingHome'\)\.addEventListener\('click', \(\) => \{\n\s+authScreen\.classList\.add\('hidden'\);\n\s+goHome\(\);/);
  assert.match(imap, /a === 'phone'\) \{ close\(\); if \(typeof returnHome === 'function'\) returnHome\(\); \}/);
  assert.match(imap, /if \(state\.open && root\?\.classList\.contains\('open'\)\) return;/);
  assert.match(imap, /if \(tutorial\?\.active\(\)\) return;/);
  assert.doesNotMatch(app + html, /TyrannyOnboarding|onboarding\.js/);
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'onboarding.js')));
  assert.match(html, /imap\/imap-tutorial\.js/); assert.match(html, /imap\/imap-tips\.js/); assert.match(html, /admin\/imap-admin-tips\.js/);
  assert.match(read('tutorials.js'), /▶ iMap Tutorial/);
});

test('walking button is "Go for a Walk"; one step per press is unchanged', () => {
  const imap = read('imap/imap.js');
  assert.doesNotMatch(imap, /Take a Step/);
  assert.equal((imap.match(/Go for a Walk/g) || []).length, 3);
  assert.match(imap, /else if \(a === 'step'\) \{\n\s+if \(state\.walkMode === 'preview'\) previewStep\(\);/);
});
