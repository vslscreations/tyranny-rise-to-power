const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const handlerModule = import(path.join(root, 'supabase/functions/get-tec-mobile-url/handler.mjs'));

function ownerVisibilityFixture(result, signedIn = true) {
  const context = {
    authBootstrapEpoch: 0,
    executiveCommandState: { visible: false },
    getAuthClient: () => ({
      auth: { getSession: async () => ({ data: { session: signedIn ? { user: { id: 'fixture' } } : null } }) },
      rpc: async (name) => { assert.equal(name, 'is_owner_for_authenticated_user'); return result; },
    }),
    renderAppGrid() {}, console,
  };
  vm.createContext(context);
  const start = app.indexOf('async function refreshExecutiveCommandVisibility()');
  const end = app.indexOf('\nasync function launchExecutiveCommand()', start);
  vm.runInContext(app.slice(start, end), context);
  return context;
}

for (const [name, result, signedIn, expected] of [
  ['TEST owner', { data: true }, true, true],
  ['ordinary citizen', { data: false }, true, false],
  ['RPC error', { data: true, error: { message: 'denied' } }, true, false],
  ['signed out', { data: true }, false, false],
]) {
  test(`Executive Command visibility is server checked for ${name}`, async () => {
    const context = ownerVisibilityFixture(result, signedIn);
    assert.equal(await context.refreshExecutiveCommandVisibility(), expected);
    assert.equal(context.executiveCommandState.visible, expected);
  });
}

test('the app grid omits the icon unless the server check made it visible', () => {
  const sourceStart = app.indexOf('function renderAppGrid()');
  const sourceEnd = app.indexOf('\nasync function refreshExecutiveCommandVisibility()', sourceStart);
  const source = app.slice(sourceStart, sourceEnd);
  for (const visible of [false, true]) {
    const buttons = [];
    const context = {
      appCatalog: { executivecommand: { name: 'Executive Command', icon: './images/icons/executive-command.svg', color: '#d9b45b', unread: 0 } },
      phoneFolderCatalog: {},
      executiveCommandState: { visible }, moderatorAppState: { visible: false },
      appGrid: { innerHTML: '', querySelectorAll: () => buttons },
      getAppDefinition: (id) => context.appCatalog[id], versionAssetUrl: (asset) => asset,
      launchExecutiveCommand() {}, openApp() {},
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    context.renderAppGrid();
    assert.equal(context.appGrid.innerHTML.includes('Executive Command'), visible);
  }
});

test('launcher opens a separate tab only after invoking the protected URL function', async () => {
  const start = app.indexOf('\nasync function launchExecutiveCommand()') + 1;
  const end = app.indexOf('\nfunction isModeratorDevOverrideEnabled()', start);
  const source = app.slice(start, end);
  const calls = [];
  const popup = { location: { replace: (url) => calls.push(['navigate', url]) }, close: () => calls.push(['close']), opener: 'parent' };
  const context = {
    executiveCommandState: { visible: true },
    window: { open: (...args) => { calls.push(['open', ...args]); return popup; }, alert() {} },
    getAuthClient: () => ({ functions: { invoke: async (name, options) => {
      calls.push(['invoke', name, options.method]);
      return { data: { url: 'https://test-host.tail.ts.net/' }, error: null };
    } } }),
    URL, console,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  await context.launchExecutiveCommand();
  assert.deepEqual(calls.map((call) => call[0]), ['open', 'invoke', 'navigate']);
  assert.equal(popup.opener, null);
  assert.deepEqual(calls.at(-1), ['navigate', 'https://test-host.tail.ts.net/']);
});

test('launcher closes the tab when the server denies its URL request', async () => {
  const start = app.indexOf('\nasync function launchExecutiveCommand()') + 1;
  const end = app.indexOf('\nfunction isModeratorDevOverrideEnabled()', start);
  const popup = { location: { replace() { assert.fail('must not navigate'); } }, closeCalled: false, close() { this.closeCalled = true; } };
  const context = {
    executiveCommandState: { visible: true }, window: { open: () => popup, alert() {} },
    getAuthClient: () => ({ functions: { invoke: async () => ({ data: null, error: new Error('forbidden') }) } }),
    URL, console: { warn() {} },
  };
  vm.createContext(context);
  vm.runInContext(app.slice(start, end), context);
  await context.launchExecutiveCommand();
  assert.equal(popup.closeCalled, true);
});

test('Edge Function returns TEC address only for the authenticated owner', async () => {
  const { createTecMobileUrlHandler } = await handlerModule;
  let owner = true;
  const handler = createTecMobileUrlHandler({
    env: (name) => ({ SUPABASE_URL: 'https://lbudrtbplhztjsazbito.supabase.co', SUPABASE_ANON_KEY: 'test-key', TEC_MOBILE_URL: 'https://test-host.tail.ts.net/' })[name],
    createClient: (_url, _key, options) => ({
      auth: { getUser: async () => ({ data: { user: options.global.headers.Authorization.endsWith('owner-token') ? { id: 'owner' } : { id: 'citizen' } }, error: null }) },
      rpc: async (name) => { assert.equal(name, 'is_owner_for_authenticated_user'); return { data: owner, error: null }; },
    }),
  });
  const request = (body = {}, token = 'owner-token', origin = 'http://localhost:8787', query = '') => new Request(`https://function.test/get-tec-mobile-url${query}`, {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  let response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).url, 'https://test-host.tail.ts.net/');

  response = await handler(request({}, 'owner-token', 'https://vslscreations.github.io'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).url, 'https://test-host.tail.ts.net/');

  owner = false;
  response = await handler(request({}, 'citizen-token'));
  assert.equal(response.status, 403);
  assert.equal((await response.text()).includes('tail.ts.net'), false);

  owner = true;
  response = await handler(request({ url: 'https://attacker.example/' }));
  assert.equal(response.status, 400);
  assert.equal((await response.text()).includes('tail.ts.net'), false);
  response = await handler(request({}, 'owner-token', 'http://localhost:8787', '?url=https%3A%2F%2Fattacker.example'));
  assert.equal(response.status, 400);
  response = await handler(request({}, ''));
  assert.equal(response.status, 401);
  response = await handler(request({}, 'owner-token', 'https://attacker.example'));
  assert.equal(response.status, 403);
});

test('invalid TEC secret never returns a launcher URL', async () => {
  const { createTecMobileUrlHandler } = await handlerModule;
  const handler = createTecMobileUrlHandler({
    env: (name) => ({ SUPABASE_URL: 'https://lbudrtbplhztjsazbito.supabase.co', SUPABASE_ANON_KEY: 'test-key', TEC_MOBILE_URL: 'http://public.example/' })[name],
    createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }),
  });
  const response = await handler(new Request('https://function.test', { method: 'POST', headers: { Origin: 'http://localhost:8787', Authorization: 'Bearer valid', 'Content-Type': 'application/json' }, body: '{}' }));
  assert.equal(response.status, 503);
  assert.equal((await response.text()).includes('public.example'), false);
});

test('TEST function allows local TEST CORS but Production function does not allow local origins', async () => {
  const { createTecMobileUrlHandler } = await handlerModule;
  const makeHandler = (supabaseUrl) => createTecMobileUrlHandler({
    env: (name) => ({ SUPABASE_URL: supabaseUrl })[name], createClient() {},
  });
  const options = (origin) => new Request('https://function.test/get-tec-mobile-url', {
    method: 'OPTIONS', headers: { Origin: origin },
  });
  assert.equal((await makeHandler('https://lbudrtbplhztjsazbito.supabase.co')(options('http://localhost:8787'))).status, 204);
  assert.equal((await makeHandler('https://msbaewlbbipflcmvjkjf.supabase.co')(options('http://localhost:8787'))).status, 403);
  assert.equal((await makeHandler('https://msbaewlbbipflcmvjkjf.supabase.co')(options('https://vslscreations.github.io'))).status, 204);
});

test('icon label and established rounded dimensions are used without changing tile CSS', () => {
  const svg = fs.readFileSync(path.join(root, 'images/icons/executive-command.svg'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'scipt.css'), 'utf8');
  assert.match(app, /name: 'Executive Command'/);
  assert.match(svg, /<svg[^>]+viewBox="0 0 120 120"/);
  assert.match(css, /\.app-icon \.icon-graphic\s*\{[^}]*width:\s*60px;[^}]*height:\s*60px;[^}]*border-radius:\s*18px;/s);
});
