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
  assert.equal(catalog.length, 1);
  assert.deepEqual(Object.keys(catalog[0]).sort(), ['icon', 'id', 'launchType', 'sourceUrl', 'title']);
  assert.deepEqual(catalog[0], {
    id: 'orbit-shift',
    title: 'Orbit Shift',
    icon: './images/icons/orbit-shift.png',
    sourceUrl: 'https://playgama.com/game/orbit-shift',
    launchType: 'external',
  });
  assert.match(app, /origin !== 'https:\/\/playgama\.com'.*pathname !== '\/game\/orbit-shift'/);
  assert.match(app, /if \(appId === 'games'\) \{\s+renderGamesApp\(body\)/);
  assert.match(html, /<script defer src="\.\/games\/game-catalog\.js/);
});

test('Orbit Shift icon is a valid PNG and has no external artwork dependency', () => {
  const iconPath = path.join(root, catalog[0].icon.replace(/^\.\//, ''));
  const image = fs.readFileSync(iconPath);
  assert.deepEqual([...image.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('Orbit Shift opens in a new tab while Tyranny remains open', () => {
  assert.doesNotMatch(app, /rpc\('(launch_game_with_daily_reward|get_my_game_daily_reward_status)'/);
  assert.match(app, /target="_blank" rel="noopener noreferrer"/);
  assert.match(app, /Open \$\{escapeHtml\(game\.title\)\} in a new tab/);
  assert.doesNotMatch(app, /<iframe|games-frame|launchEmbeddedGame/);
  assert.match(css, /\.game-tile:focus-visible/);
});

test('Games menu has no incentive banner or reward status messaging', () => {
  assert.doesNotMatch(app, /PLAY &amp; EARN|Reward Claimed|Reward Available|Daily launch reward/);
  assert.doesNotMatch(app, /games-earn-banner|game-reward-status|games-reward-notice/);
});

test('floating Home returns to the phone app grid instead of launching iMap', () => {
  assert.match(html, /aria-label="Return to phone home"/);
  assert.match(app, /function goHome\(\) \{\s+returnHome\(\);\s+\}/);
  assert.doesNotMatch(app, /function goHome\(\)[\s\S]{0,100}openApp\('imap'\)/);
});
