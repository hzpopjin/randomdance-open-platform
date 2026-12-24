const assert = require('node:assert/strict');
const { test, afterEach, after } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Module, createRequire } = require('node:module');
const { JSDOM } = require('jsdom');
const ts = require('typescript');
const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://component.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
let root, container, requests;
const pending = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const box = props => React.createElement('div', null, props.children);
// Test real React page/effect lifecycle. Presentational AntD controls and all
// remote APIs are test doubles; no browser E2E or real network is claimed.
const Select = props => React.createElement('select', {
  'data-placeholder': props.placeholder, disabled: props.disabled, value: props.value ?? '',
  onChange: event => props.onChange(Number(event.target.value)),
}, React.createElement('option', { value: '' }, 'Select'), ...(props.options || []).map(option => React.createElement('option', { key: option.value, value: option.value }, option.label)));
const sourcePath = path.resolve(__dirname, '../src/pages/playlist/browse/index.tsx');
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
const localRequire = createRequire(sourcePath);
loaded.require = name => {
  if (name === 'antd') return {
    Card: box, Input: Object.assign(box, { Search: box }), Button: box, Table: box, Tag: box, Select, Space: box,
    message: { error() {}, warning() {}, success() {} }, Typography: { Title: box, Text: box, Paragraph: box },
    Row: box, Col: box, List: Object.assign(box, { Item: box }), Divider: box, Modal: () => null,
  };
  if (name === '@ant-design/icons') return new Proxy({}, { get: () => box });
  if (name === 'react-router-dom') return { useNavigate: () => () => {} };
  if (name === './Browser' || name === './PickEditor') return box;
  if (name === '../../../utils/playlist') return {};
  if (name === '../../../services/registration') return {
    getOrganizers: async () => ({ data: { list: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }] } }),
    getAvailableSessions: id => { const request = pending(); requests.set(id, request); return request.promise; },
  };
  if (name === '../../../services/user-submissions') return { submitSubmission: async () => {} };
  if (name === '../../../config/constants') return { PLAY_PART_MAP: {} };
  return localRequire(name);
};
loaded._compile(ts.transpileModule(readFileSync(sourcePath, 'utf8'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText, sourcePath);
const settle = action => act(async () => { await action?.(); });
const organizer = () => [...document.querySelectorAll('select')].find(el => el.dataset.placeholder === '请先选择主办方' && !el.disabled);
const session = () => [...document.querySelectorAll('select')].find(el => el.dataset.placeholder === '请选择场次');
const choose = async id => settle(() => { organizer().value = String(id); organizer().dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
const response = id => ({ data: { list: [{ id: id * 100, name: `Session ${id}`, event_date: '2030-01-01' }] } });
async function mount() {
  requests = new Map(); container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container); await settle(() => root.render(React.createElement(loaded.exports.default)));
}
afterEach(async () => { await settle(() => root?.unmount()); container?.remove(); });
after(() => dom.window.close());

test('playlist clears stale options and disables selection while changing organizer', async () => {
  await mount(); await choose(1); await settle(() => requests.get(1).resolve(response(1)));
  assert.match(session().textContent, /Session 1/);
  await choose(2);
  assert.equal(session().disabled, true);
  assert.doesNotMatch(session().textContent, /Session 1/);
  await settle(() => requests.get(2).resolve(response(2)));
  assert.equal(session().disabled, false);
  assert.match(session().textContent, /Session 2/);
});

test('late playlist session responses cannot overwrite a newer organizer or clear loading', async () => {
  await mount(); await choose(1); await choose(2);
  await settle(() => requests.get(1).resolve(response(1)));
  assert.equal(session().disabled, true);
  assert.doesNotMatch(session().textContent, /Session 1/);
  await settle(() => requests.get(2).resolve(response(2)));
  assert.equal(session().disabled, false);
  assert.match(session().textContent, /Session 2/);
});

test('failed playlist session lookup removes old options and permits another organizer lookup', async () => {
  await mount(); await choose(1); await settle(() => requests.get(1).resolve(response(1)));
  await choose(2); await settle(() => requests.get(2).reject(new Error('Fixture failure')));
  assert.equal(session().disabled, false);
  assert.doesNotMatch(session().textContent, /Session 1/);
  await choose(3); await settle(() => requests.get(3).resolve(response(3)));
  assert.match(session().textContent, /Session 3/);
});
