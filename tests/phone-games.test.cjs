const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const catalog = require('../games/game-catalog.js');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'scipt.css'), 'utf8');
test('Games folder uses the approved executive crest as its home-screen artwork', () => {
  const imagePath = path.join(root, 'images/icons/tyranny_games_executive_crest.png');
  const image = fs.readFileSync(imagePath);
  assert.deepEqual([...image.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(image.readUInt32BE(16), 512);
  assert.equal(image.readUInt32BE(20), 512);
  assert.match(app, /games: \{ name: 'Games', icon: '\.\/images\/icons\/tyranny_games_executive_crest\.png'/);
  assert.match(app, /const iconMarkup = app\.icon\.startsWith\('\.'\)[\s\S]{0,280}app-icon-image/);
});

test('Games folder uses a reusable catalog with the approved Orbit Shift public page', () => {
  assert.ok(Object.isFrozen(catalog));
  assert.equal(catalog.length, 3);
  for (const game of catalog) {
    assert.ok(Object.isFrozen(game));
    assert.deepEqual(Object.keys(game).sort(), ['icon', 'id', 'launchType', 'sourceUrl', 'title']);
  }
  assert.deepEqual(catalog[0], {
    id: 'orbit-shift',
    title: 'Orbit Shift',
    icon: './images/icons/orbit-shift.png',
    sourceUrl: 'https://playgama.com/game/orbit-shift',
    launchType: 'external',
  });
  assert.match(app, /'orbit-shift': Object\.freeze\(\{ origin: 'https:\/\/playgama\.com', pathname: '\/game\/orbit-shift' \}\)/);
  assert.match(app, /if \(appId === 'games'\) \{\s+renderGamesApp\(body\)/);
  assert.match(html, /<script defer src="\.\/games\/game-catalog\.js/);
});

test('Klipzi City sits after Orbit Shift and opens its approved public page externally', () => {
  assert.equal(catalog[0].id, 'orbit-shift', 'existing game stays first');
  assert.deepEqual(catalog[1], {
    id: 'klipzi-city',
    title: 'Klipzi City',
    icon: './images/icons/klipzi-city.png',
    sourceUrl: 'https://play.city.klipzi.com/',
    launchType: 'external',
  });
  assert.match(app, /'klipzi-city': Object\.freeze\(\{ origin: 'https:\/\/play\.city\.klipzi\.com', pathname: '\/' \}\)/);
});

test('New World Champions is appended with its exact approved external page', () => {
  assert.equal(catalog[0].id, 'orbit-shift');
  assert.equal(catalog[1].id, 'klipzi-city');
  assert.deepEqual(catalog[2], {
    id: 'new-world-champions',
    title: 'New World Champions',
    icon: './images/icons/new-world-champions.png',
    sourceUrl: 'https://newworldchampions.tech/gioca/',
    launchType: 'external',
  });
  assert.match(app, /'new-world-champions': Object\.freeze\(\{ origin: 'https:\/\/newworldchampions\.tech', pathname: '\/gioca\/' \}\)/);
});

test('only exact approved game pages can be opened from the Games folder', () => {
  const start = app.indexOf('const APPROVED_EXTERNAL_GAMES'), end = app.indexOf('function renderGamesApp');
  const approvedExternalGameUrl = new Function(`${app.slice(start, end)}; return approvedExternalGameUrl;`)();
  assert.equal(approvedExternalGameUrl(catalog[0]), 'https://playgama.com/game/orbit-shift');
  assert.equal(approvedExternalGameUrl(catalog[1]), 'https://play.city.klipzi.com/');
  assert.equal(approvedExternalGameUrl(catalog[2]), 'https://newworldchampions.tech/gioca/');
  const newWorldChampions = catalog[2];
  for (const sourceUrl of ['http://newworldchampions.tech/gioca/', 'https://newworldchampions.tech.evil.example/gioca/', 'https://newworldchampions.tech/other', 'https://newworldchampions.tech/gioca/?ref=x', 'https://user@newworldchampions.tech/gioca/']) {
    assert.equal(approvedExternalGameUrl({ ...newWorldChampions, sourceUrl }), null, sourceUrl);
  }
  const klipzi = catalog[1];
  for (const sourceUrl of ['http://play.city.klipzi.com/', 'https://play.city.klipzi.com.evil.example/', 'https://evil.example/?u=https://play.city.klipzi.com/',
    'https://play.city.klipzi.com/other', 'https://play.city.klipzi.com/?ref=x', 'https://play.city.klipzi.com/#x', 'https://user@play.city.klipzi.com/', 'javascript:alert(1)']) {
    assert.equal(approvedExternalGameUrl({ ...klipzi, sourceUrl }), null, sourceUrl);
  }
  assert.equal(approvedExternalGameUrl({ ...klipzi, id: 'orbit-shift' }), null, 'a game cannot borrow another game\'s approval');
  assert.equal(approvedExternalGameUrl({ ...klipzi, id: '__proto__' }), null);
  assert.equal(approvedExternalGameUrl({ ...klipzi, launchType: 'embedded' }), null);
});

test('every game icon is a local 512×512 PNG with no external artwork dependency', () => {
  for (const game of catalog) {
    assert.match(game.icon, /^\.\/images\/icons\/[a-z0-9-]+\.png$/);
    const image = fs.readFileSync(path.join(root, game.icon.replace(/^\.\//, '')));
    assert.deepEqual([...image.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(image.readUInt32BE(16), 512);
    assert.equal(image.readUInt32BE(20), 512);
  }
});

test('Orbit Shift opens in a new tab while Tyranny remains open', () => {
  assert.doesNotMatch(app, /rpc\('(launch_game_with_daily_reward|get_my_game_daily_reward_status)'/);
  assert.match(app, /target="_blank" rel="noopener noreferrer"/);
  assert.match(app, /Open \$\{escapeHtml\(game\.title\)\} in a new tab/);
  assert.doesNotMatch(app, /<iframe|games-frame|launchEmbeddedGame/);
  assert.match(css, /\.game-tile:focus-visible/);
});

test('Games menu has no footer invitation and centers game titles', () => {
  assert.doesNotMatch(app, /More games can be added/i);
  assert.doesNotMatch(app, /games-footnote/);
  assert.match(css, /\.game-tile\{[^}]*text-align:center/);
  assert.doesNotMatch(app, /PLAY &amp; EARN|Reward Claimed|Reward Available|Daily launch reward/);
  assert.doesNotMatch(app, /games-earn-banner|game-reward-status|games-reward-notice/);
});

test('floating Home returns to the phone app grid instead of launching iMap', () => {
  assert.match(html, /aria-label="Return to phone home"/);
  assert.match(app, /function goHome\(\) \{\s+returnHome\(\);\s+\}/);
  assert.doesNotMatch(app, /function goHome\(\)[\s\S]{0,100}openApp\('imap'\)/);
});
