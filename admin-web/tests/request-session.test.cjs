const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const entries = new Map([['rd_open_token_v2', 'old-token']]);
  const localStorage = { getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
  const window = { location: { href: '/playlist/mine' } };
  const handlers = {};
  const client = { interceptors: {
    request: { use: fn => { handlers.request = fn; } },
    response: { use: (success, failure) => { handlers.success = success; handlers.failure = failure; } },
  } };
  const source = readFileSync('src/utils/request.ts', 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, { exports: {}, localStorage, window, require: () => ({ create: () => client, AxiosHeaders: require('axios').AxiosHeaders }) });
  const config = handlers.request({ url: '/identity/profile', headers: {} });
  return { entries, window, handlers, config };
}

test('stale profile 401 after new login preserves the new session and location', async () => {
  const f = fixture();
  f.entries.set('rd_open_token_v2', 'new-login-token');
  await assert.rejects(f.handlers.failure({ response: { status: 401 }, config: f.config }));
  assert.equal(f.entries.get('rd_open_token_v2'), 'new-login-token');
  assert.equal(f.window.location.href, '/playlist/mine');
});

test('current session 401 clears its token and redirects to login', async () => {
  const f = fixture();
  await assert.rejects(f.handlers.failure({ response: { status: 401 }, config: f.config }));
  assert.equal(f.entries.has('rd_open_token_v2'), false);
  assert.equal(f.window.location.href, '/login');
});

test('guest proof 401 does not clear an existing session', async () => {
  const f = fixture();
  f.config.url = '/identity/guest';
  await assert.rejects(f.handlers.failure({ response: { status: 401 }, config: f.config }));
  assert.equal(f.entries.get('rd_open_token_v2'), 'old-token');
  assert.equal(f.window.location.href, '/playlist/mine');
});

test('unauthenticated or post-logout responses cannot redirect or erase a newer session', async () => {
  const f = fixture();
  await assert.rejects(f.handlers.failure({ response: { status: 401 }, config: { headers: {} } }));
  assert.equal(f.entries.get('rd_open_token_v2'), 'old-token');
  f.entries.delete('rd_open_token_v2');
  await assert.rejects(f.handlers.failure({ response: { status: 401 }, config: f.config }));
  assert.equal(f.window.location.href, '/playlist/mine');
});

test('business expiry code respects the same request session boundary', async () => {
  const f = fixture();
  f.entries.set('rd_open_token_v2', 'new-login-token');
  await assert.rejects(f.handlers.success({ data: { code: 10002 }, config: f.config }));
  assert.equal(f.entries.get('rd_open_token_v2'), 'new-login-token');
  const currentConfig = f.handlers.request({ headers: {} });
  await assert.rejects(f.handlers.success({ data: { code: 10002 }, config: currentConfig }));
  assert.equal(f.entries.has('rd_open_token_v2'), false);
});

test('new logins omit any existing bearer and surface the account error without expiring the current session', async () => {
  const f = fixture();
  for (const action of ['login', 'register', 'guest']) {
    const config = f.handlers.request({ url: '/identity/' + action, headers: {} });
    assert.equal(config.headers.Authorization, undefined);
    await assert.rejects(f.handlers.failure({ response: { status: 401, data: { message: '用户名或密码错误' } }, config }), /用户名或密码错误/);
    assert.equal(f.entries.get('rd_open_token_v2'), 'old-token');
    assert.equal(f.window.location.href, '/playlist/mine');
  }
});
