const assert = require('node:assert/strict');
const { test, after, afterEach } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Module, createRequire } = require('node:module');
const vm = require('node:vm');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

function load(file, requireFn = require) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, { exports, require: requireFn });
  return exports;
}
const utils = load('src/utils/pushChannels.ts');
const catalog = { provider: 'huawei', label: '华为', platform: 'android', fields: ['appId', 'packageName', 'channelId', 'marketingChannelId', 'category', 'marketingCategory'], requiredFields: ['appId', 'packageName'], secretFields: ['appSecret'], requiredSecrets: ['appSecret'] };
const apns = { provider: 'apns_sandbox', label: 'APNs 沙盒', platform: 'ios', fields: ['teamId', 'keyId', 'bundleId'], requiredFields: ['teamId', 'keyId', 'bundleId'], secretFields: ['authKey'], requiredSecrets: ['authKey'] };
const config = (provider = 'huawei') => ({ provider, revision: 3, mode: 'dry_run', fields: { appId: 'fixture-app', packageName: 'cn.example.test' }, hasSecrets: { appSecret: true, authKey: true }, configured: true, live_send_available: false, updated_at: null });
const serial = value => JSON.parse(JSON.stringify(value));

test('write payload replaces allowed public fields, leaves blank secrets untouched and clears only explicitly', () => {
  const input = utils.buildPushChannelInput(catalog, config(), { mode: 'disabled', fields: { appId: ' changed ', injected: 'no' }, secrets: { appSecret: '   ', injected: 'no' } });
  assert.equal(input.revision, 3);
  assert.equal(input.fields.appId, 'changed');
  assert.equal(input.fields.packageName, '');
  assert.equal(Object.keys(input.fields).length, 6);
  assert.equal(input.secrets, undefined);
  assert.deepEqual(serial(utils.buildPushChannelInput(catalog, config(), { mode: 'disabled', secrets: { appSecret: 'new-fixture' } }).secrets), { appSecret: 'new-fixture' });
  assert.deepEqual(serial(utils.buildPushChannelInput(catalog, config(), { mode: 'disabled', secrets: { appSecret: 'new-fixture' }, clearSecrets: { appSecret: true } }).secrets), { appSecret: null });
  const initial = utils.channelInitialValues({ ...catalog, fields: [...catalog.fields, 'appSecret', 'authKey'] }, { ...config(), fields: { appId: 'public', appSecret: 'DO_NOT_ECHO', authKey: 'DO_NOT_ECHO' }, secrets: { appSecret: 'DO_NOT_ECHO' } });
  assert.doesNotMatch(JSON.stringify(initial), /DO_NOT_ECHO/);
  assert.equal(initial.secrets, undefined);
});

test('dry-run validation requires declared fields and stored/replacement secrets, disabled drafts permit clearing', () => {
  const valid = utils.buildPushChannelInput(catalog, config(), { mode: 'dry_run', fields: config().fields });
  assert.equal(utils.validatePushChannelInput(catalog, config(), valid), undefined);
  assert.ok(utils.validatePushChannelInput(catalog, config(), { ...valid, secrets: { appSecret: null } }));
  assert.ok(utils.validatePushChannelInput(catalog, { ...config(), hasSecrets: {} }, valid));
  assert.ok(utils.validatePushChannelInput({ ...catalog, provider: 'xiaomi', requiredFields: [...catalog.requiredFields, 'channelId'] }, config(), valid));
  assert.equal(utils.validatePushChannelInput(catalog, config(), { revision: 3, mode: 'disabled', fields: {}, secrets: { appSecret: null } }), undefined);
  assert.equal(utils.pushFieldLabel('honor', 'appKey'), 'Push Client ID（appKey）');
  assert.match(utils.pushProviderHelp.xiaomi, /channelId/);
  assert.match(utils.pushFieldHelp({ ...catalog, provider: 'vivo' }, 'channelId'), /不使用/);
});

test('services use only owner-scoped bounded configuration/simulation/log endpoints', async () => {
  const calls = [];
  const request = Object.fromEntries(['get', 'post', 'put'].map(method => [method, async (...args) => { calls.push([method, ...args]); return { data: [] }; }]));
  const service = load('src/services/push-channels.ts', () => request);
  await service.getPushChannels();
  await service.updatePushChannel('huawei', { revision: 3, mode: 'disabled', fields: {} });
  await service.dryRunPushChannel('huawei', { revision: 3, scenario: 'accepted', idempotencyKey: 'fixture' });
  await service.getPushChannelLogs();
  await service.getPushChannelLogs(50);
  assert.deepEqual(calls.map(call => call.slice(0, 2)), [['get', '/admin/push-channels'], ['put', '/admin/push-channels/huawei'], ['post', '/admin/push-channels/huawei/dry-run'], ['get', '/admin/push-channels/logs'], ['get', '/admin/push-channels/logs']]);
  assert.deepEqual(serial(calls[4][2]), { params: { before: 50 } });
  assert.equal(Object.keys(service).length, 4);
});

test('route is lazy and guarded for roles 1/2 with both menus, no credential persistence or raw error echo', () => {
  const routes = readFileSync('src/config/routes.tsx', 'utf8');
  const menu = readFileSync('src/components/layout/AdminLayout.tsx', 'utf8');
  const page = readFileSync('src/pages/push-config/index.tsx', 'utf8');
  assert.match(routes, /const PushConfigPage = lazy/);
  assert.match(routes, /path: 'push-config', element: <RequireRole roles=\{\[1, 2\]\}/);
  assert.equal((menu.match(/key: '\/admin\/push-config'/g) || []).length, 2);
  assert.match(page, /key=\{`\$\{user.id\}:\$\{user.role\}:\$\{token\}`\}/);
  assert.doesNotMatch(page, /localStorage|sessionStorage|console\.|dangerouslySetInnerHTML|error\.message/);
  assert.match(page, /crypto.randomUUID\(\)/);
});

// Real React + Ant Design form controls; no browser network, auth server or provider credentials.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://component.test/', pretendToBeVisual: true });
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'ShadowRoot', 'SVGElement', 'HTMLInputElement', 'MutationObserver', 'Event', 'MouseEvent']) global[key] = dom.window[key];
const computedStyle = dom.window.getComputedStyle.bind(dom.window);
dom.window.getComputedStyle = element => computedStyle(element);
global.getComputedStyle = dom.window.getComputedStyle;
global.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
global.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
global.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
global.ResizeObserver = dom.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
const NativeMessageChannel = global.MessageChannel;
const channels = [];
global.MessageChannel = class extends NativeMessageChannel { constructor() { super(); channels.push(this); } };
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const antd = require('antd');
const originalUseForm = antd.Form.useForm;
let form, root, container, auth, loadImpl, logImpl, updateImpl, dryImpl, updates, dryRuns, logRequests, loadCalls;
antd.Form.useForm = (...args) => { const result = originalUseForm(...args); form = result[0]; return result; };
const useAuthStore = Object.assign(() => auth, { getState: () => auth });
const sourcePath = path.resolve(__dirname, '../src/pages/push-config/index.tsx');
const requireFromPage = createRequire(sourcePath);
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded.require = name => {
  if (name.endsWith('/authStore')) return { useAuthStore };
  if (name.endsWith('/role')) return { canAccessAdmin: role => [1, 2].includes(Number(role)) };
  if (name.endsWith('/pushChannels')) return utils;
  if (name.endsWith('/push-channels')) return {
    getPushChannels: () => { ++loadCalls; return loadImpl(); },
    getPushChannelLogs: before => { logRequests.push(before); return logImpl(before); },
    updatePushChannel: (provider, input) => { updates.push({ provider, input: serial(input), original: input }); return updateImpl(provider, input); },
    dryRunPushChannel: (provider, input) => { dryRuns.push({ provider, input: serial(input) }); return dryImpl(provider, input); },
  };
  return requireFromPage(name);
};
loaded._compile(ts.transpileModule(readFileSync(sourcePath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, sourcePath);
const Page = loaded.exports.default;
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
const list = (providers = [catalog], configs = providers.map(item => config(item.provider))) => ({ data: { providers, configs, live_send_available: false } });
const log = (id, status = 'simulated_success') => ({ id, provider: 'huawei', operation: 'dry_run', status, code: status === 'simulated_success' ? 'DRY_RUN_ACCEPTED' : 'DRY_RUN_REJECTED', config_revision: 3, created_at: '2030-01-01', simulated: true });
async function settle(action = () => {}) { await act(async () => { await action(); await new Promise(resolve => setTimeout(resolve, 35)); }); }
function button(label) { return [...document.querySelectorAll('button')].find(item => item.textContent.trim() === label); }
async function click(label) { const el = button(label); assert.ok(el, label); await settle(() => el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))); }
async function mount(options = {}) {
  auth = { token: 'synthetic-test-token', user: { id: 11, role: 2 } };
  updates = []; dryRuns = []; logRequests = []; loadCalls = 0;
  loadImpl = options.load || (async () => list());
  logImpl = options.logs || (async () => ({ data: { items: [], nextBefore: null } }));
  updateImpl = options.update || (async () => ({ data: config() }));
  dryImpl = options.dry || (async () => ({ data: log(101) }));
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await settle(() => root.render(React.createElement(Page)));
}
afterEach(async () => { if (root) await settle(() => root.unmount()); root = null; container?.remove(); form = undefined; });
after(() => { antd.Form.useForm = originalUseForm; for (const c of channels) { c.port1.close(); c.port2.close(); } global.MessageChannel = NativeMessageChannel; dom.window.close(); });

test('page shows saved indicators and blank secret controls without echoing response secrets', async () => {
  await mount({ load: async () => list([catalog], [{ ...config(), secrets: { appSecret: 'SERVER_SECRET_FIXTURE' } }]) });
  assert.match(container.textContent, /真实发送不可用/);
  assert.match(container.textContent, /已保存密钥/);
  assert.equal(container.querySelector('input[type=password]').value, '');
  assert.doesNotMatch(container.innerHTML, /SERVER_SECRET_FIXTURE/);
  assert.equal(button('模拟接受').disabled, false);
});

test('repeated save is single-flight, failure clears secrets and blocks overwrite until explicit reload', async () => {
  const pending = deferred();
  await mount({ update: () => pending.promise });
  await settle(() => form.setFieldsValue({ secrets: { appSecret: 'TRANSIENT_SECRET_FIXTURE' } }));
  const oldForm = form;
  await settle(() => { form.submit(); form.submit(); });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].input.secrets.appSecret, 'TRANSIENT_SECRET_FIXTURE');
  await settle(() => pending.reject(new Error('SERVER_ECHO_TRANSIENT_SECRET_FIXTURE')));
  assert.equal(oldForm.getFieldValue(['secrets', 'appSecret']), undefined);
  assert.deepEqual(serial(updates[0].original.secrets), {});
  assert.doesNotMatch(container.textContent, /SERVER_ECHO_TRANSIENT_SECRET_FIXTURE/);
  assert.match(container.textContent, /重新加载最新配置/);
  await settle(() => form.submit());
  assert.equal(updates.length, 1);
  loadImpl = async () => list([catalog], [{ ...config(), revision: 4 }]);
  await click('重新加载最新配置');
  updateImpl = async () => ({ data: config() });
  await settle(() => form.submit());
  assert.equal(updates.length, 2);
  assert.equal(updates[1].input.revision, 4);
  assert.equal(updates[1].input.secrets, undefined);
});

test('successful save clears secrets and refreshes configuration and audit logs', async () => {
  await mount();
  const oldForm = form;
  await settle(() => form.setFieldsValue({ secrets: { appSecret: 'TRANSIENT_FIXTURE' } }));
  await settle(() => form.submit());
  assert.equal(updates.length, 1);
  assert.equal(oldForm.getFieldValue(['secrets', 'appSecret']), undefined);
  assert.equal(container.querySelector('input[type=password]').value, '');
  assert.match(container.textContent, /配置已保存/);
  assert.equal(loadCalls, 2);
  assert.equal(logRequests.length, 2);
});

test('double simulation click uses one request; retry keeps key, scenario, revision and then permits a new test', async () => {
  const pending = deferred();
  await mount({ dry: () => pending.promise });
  const accept = button('模拟接受');
  await settle(() => { accept.click(); accept.click(); });
  assert.equal(dryRuns.length, 1);
  assert.match(dryRuns[0].input.idempotencyKey, /^[a-f0-9-]{36}$/);
  await settle(() => pending.reject(new Error('DO_NOT_ECHO')));
  assert.equal(button('模拟拒绝').disabled, true);
  assert.equal(button('保存配置').disabled, true);
  dryImpl = async () => ({ data: log(101) });
  await click('重试同一次模拟');
  assert.deepEqual(dryRuns[1], dryRuns[0]);
  assert.match(container.textContent, /模拟记录 #101/);
  assert.doesNotMatch(container.textContent, /DO_NOT_ECHO/);
  await click('模拟拒绝');
  assert.equal(dryRuns.length, 3);
  assert.equal(dryRuns[2].input.scenario, 'rejected');
  assert.notEqual(dryRuns[2].input.idempotencyKey, dryRuns[0].input.idempotencyKey);
});

test('disabled/incomplete configuration cannot simulate', async () => {
  await mount({ load: async () => list([catalog], [{ ...config(), mode: 'disabled', configured: false, revision: 0 }]) });
  assert.equal(button('模拟接受').disabled, true);
  assert.equal(button('模拟拒绝').disabled, true);
  await click('模拟接受');
  assert.equal(dryRuns.length, 0);
});

test('cancel clears secrets and ignores late save success', async () => {
  const pending = deferred();
  await mount({ update: () => pending.promise });
  await settle(() => form.setFieldsValue({ secrets: { appSecret: 'CANCEL_FIXTURE' } }));
  const oldForm = form;
  await settle(() => form.submit());
  await click('取消编辑');
  assert.equal(oldForm.getFieldValue(['secrets', 'appSecret']), undefined);
  assert.equal(container.querySelector('input[type=password]'), null);
  await settle(() => pending.resolve({ data: config() }));
  assert.equal(loadCalls, 1);
  assert.doesNotMatch(container.textContent, /配置已保存/);
});

test('APNs file values never appear in DOM and cancel discards a pending local file read', async () => {
  await mount({ load: async () => list([apns], [{ ...config('apns_sandbox'), fields: { teamId: 'ABCDEFGHIJ', keyId: '0123456789', bundleId: 'cn.example.test' } }]) });
  const pem = '-----BEGIN PRIVATE KEY-----\nONLY_A_SYNTHETIC_FIXTURE\n-----END PRIVATE KEY-----';
  await settle(() => form.setFieldsValue({ secrets: { authKey: pem } }));
  assert.match(container.textContent, /已载入新的私钥/);
  assert.doesNotMatch(container.innerHTML, /ONLY_A_SYNTHETIC_FIXTURE|BEGIN PRIVATE KEY/);
  const pending = deferred();
  const picker = container.querySelector('input[type=file]');
  Object.defineProperty(picker, 'files', { value: [{ size: 100, text: () => pending.promise }] });
  await settle(() => picker.dispatchEvent(new dom.window.Event('change', { bubbles: true })));
  const oldForm = form;
  assert.equal(button('保存配置').disabled, true);
  await settle(() => form.submit());
  assert.equal(updates.length, 0);
  await click('取消编辑');
  await settle(() => pending.resolve(pem));
  assert.equal(oldForm.getFieldValue(['secrets', 'authKey']), undefined);
  assert.doesNotMatch(container.innerHTML, /ONLY_A_SYNTHETIC_FIXTURE/);
});

test('older identity config load cannot replace new account results; logout clears the page', async () => {
  const older = deferred(), newer = deferred();
  let count = 0;
  await mount({ load: () => ++count === 1 ? older.promise : newer.promise });
  // Loading buttons are locked by Ant Design; invoke a newer load through remounting identity.
  auth = { token: 'new-synthetic-token', user: { id: 22, role: 2 } };
  await settle(() => root.render(React.createElement(Page)));
  await settle(() => newer.resolve(list()));
  assert.match(container.textContent, /fixture-app|华为推送/);
  await settle(() => older.resolve(list([apns])));
  assert.equal(container.querySelector('input[type=file]'), null);
  auth = { token: null, user: null };
  await settle(() => root.render(React.createElement(Page)));
  assert.equal(container.textContent, '');
});

test('older cursor page cannot overwrite a refreshed log list', async () => {
  const older = deferred();
  let freshCalls = 0;
  await mount({ logs: before => before === undefined ? Promise.resolve({ data: { items: [log(++freshCalls === 1 ? 100 : 200)], nextBefore: 100 } }) : older.promise });
  await click('加载更早的 50 条');
  assert.deepEqual(logRequests, [undefined, 100]);
  // A completed dry-run triggers a newer refresh while pagination is in flight.
  await click('模拟接受');
  assert.equal(logRequests.length, 3);
  await settle(() => older.resolve({ data: { items: [log(99)], nextBefore: null } }));
  const rows = [...container.querySelectorAll('tr[data-row-key]')].map(row => row.getAttribute('data-row-key'));
  assert.deepEqual(rows, ['200']);
});

test('config audit rows are not presented as simulated failures and unknown codes are not echoed', async () => {
  await mount({ logs: async () => ({ data: { items: [{ ...log(301), operation: 'config_updated', status: 'saved_disabled', code: 'UNTRUSTED_SECRET_ECHO', simulated: false }], nextBefore: null } }) });
  assert.match(container.textContent, /已保存（停用）/);
  assert.match(container.textContent, /未知代码/);
  assert.doesNotMatch(container.textContent, /UNTRUSTED_SECRET_ECHO/);
});

test('switching provider clears password input and ignores late save response from the old provider', async () => {
  const pending = deferred();
  await mount({ load: async () => list([catalog, apns]), update: () => pending.promise });
  await settle(() => form.setFieldsValue({ secrets: { appSecret: 'PROVIDER_SWITCH_FIXTURE' } }));
  const oldForm = form;
  await settle(() => form.submit());
  const picker = container.querySelector('input[aria-label="推送渠道"]');
  assert.ok(picker);
  await settle(() => picker.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true })));
  const option = [...document.querySelectorAll('.ant-select-item-option')].find(item => item.textContent.includes('Apple APNs（沙盒）'));
  assert.ok(option, 'APNs option is visible');
  await settle(() => option.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
  assert.equal(oldForm.getFieldValue(['secrets', 'appSecret']), undefined);
  assert.ok(container.querySelector('input[type=file]'));
  await settle(() => pending.resolve({ data: config() }));
  assert.equal(loadCalls, 1);
  assert.ok(container.querySelector('input[type=file]'));
  assert.doesNotMatch(container.textContent, /配置已保存|PROVIDER_SWITCH_FIXTURE/);
});

test('account change while saving clears previous secret and ignores the old account result', async () => {
  const pending = deferred();
  await mount({ update: () => pending.promise });
  await settle(() => form.setFieldsValue({ secrets: { appSecret: 'ACCOUNT_SWITCH_FIXTURE' } }));
  const oldForm = form;
  await settle(() => form.submit());
  auth = { token: 'second-synthetic-token', user: { id: 22, role: 2 } };
  await settle(() => root.render(React.createElement(Page)));
  assert.equal(oldForm.getFieldValue(['secrets', 'appSecret']), undefined);
  await settle(() => pending.resolve({ data: config() }));
  assert.equal(loadCalls, 2);
  assert.doesNotMatch(container.textContent, /配置已保存|ACCOUNT_SWITCH_FIXTURE/);
  assert.equal(container.querySelector('input[type=password]').value, '');
});


test('current provider labels remain complete and vivo approved-template fields reach the write payload', () => {
  assert.deepEqual(Object.keys(utils.pushProviderLabels).sort(), ['apns_sandbox','apns_production','huawei','oppo','vivo','xiaomi','honor'].sort());
  assert.equal(utils.pushFieldLabel('oppo','appSecret'), 'MasterSecret（服务端密钥）');
  assert.match(utils.pushFieldLabel('vivo','appKey'), /OAuth Client ID/);
  const schema = { ...catalog, provider:'vivo', fields:['appId','packageName','templateId'], requiredFields:['appId','packageName','templateId'], secretFields:['appKey','appSecret'], requiredSecrets:['appKey','appSecret'] };
  const saved = { ...config('vivo'), hasSecrets:{appKey:true,appSecret:true}, fields:{appId:'123',packageName:'cn.example.fixture',templateId:'approved-template'} };
  const input = utils.buildPushChannelInput(schema,saved,{mode:'dry_run',fields:{...saved.fields,category:'1'}});
  assert.equal(input.fields.templateId,'approved-template');
  assert.equal(input.fields.category,undefined);
  assert.equal(utils.validatePushChannelInput(schema,saved,input),undefined);
  assert.ok(utils.validatePushChannelInput(schema,saved,{...input,fields:{...input.fields,templateId:''}}));
});
