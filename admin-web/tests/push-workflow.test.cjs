const assert = require('node:assert/strict');
const { test, after, afterEach } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Module, createRequire } = require('node:module');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
// Exercise real React components, Ant Design controls and Forms. Only API/auth boundaries are mocked.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://component.test/', pretendToBeVisual: true });
for (const key of ['window','document','HTMLElement','Element','Node','ShadowRoot','SVGElement','HTMLInputElement','MutationObserver','Event','MouseEvent']) global[key] = dom.window[key];
const computedStyle = dom.window.getComputedStyle.bind(dom.window);
global.getComputedStyle = dom.window.getComputedStyle = el => computedStyle(el);
global.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
global.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
global.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = () => ({ matches: false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}, dispatchEvent(){} });
global.ResizeObserver = dom.window.ResizeObserver = class { observe(){} unobserve(){} disconnect(){} };
const NativeMessageChannel = global.MessageChannel, ports = [];
global.MessageChannel = class extends NativeMessageChannel { constructor(){ super(); ports.push(this); } };
const React = require('react'), { act } = React, { createRoot } = require('react-dom/client'), antd = require('antd');
let form, root, container, auth, api, calls, refreshed, closed, created;
const originalUseForm = antd.Form.useForm;
antd.Form.useForm = (...args) => { const result = originalUseForm(...args); form = result[0]; return result; };
const useAuthStore = Object.assign(() => auth, { getState: () => auth });
const cache = {};
function load(relative, extra = '') {
 const file = path.resolve(__dirname, '../src', relative);
 if (cache[file]) return cache[file];
 const loaded = new Module(file, module), nativeRequire = createRequire(file);
 loaded.filename = file; loaded.paths = Module._nodeModulePaths(path.dirname(file));
 loaded.require = name => {
  if (name.endsWith('/authStore')) return { useAuthStore };
  if (/\/services\//.test(name)) return new Proxy({}, { get: (_, key) => (...args) => { calls.push([key, structuredClone(args)]); return api[key](...args); } });
  if (name.startsWith('.')) {
   const target = path.resolve(path.dirname(file), name);
   return load(path.relative(path.resolve(__dirname, '../src'), target + '.ts'));
  }
  return nativeRequire(name);
 };
 loaded._compile(ts.transpileModule(readFileSync(file,'utf8') + extra, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, file);
 return cache[file] = loaded.exports;
}
const delivery = load('pages/push-deliveries/index.tsx', '\nexport { DeliveryComposer, DeliveryReview, DeliveryWorkspace };');
const notifications = load('pages/notifications/index.tsx', '\nexport { Enrollment, DeviceCard, NotificationWorkspace };');
const utils = load('utils/pushDeliveries.ts');
const identity = { id: 11, role: 2, token: 'synthetic' };
const device = { id: '11111111-1111-4111-8111-111111111111', organizerId: 11, userId: 21, provider: 'huawei', appIdentifier: 'cn.example.test', revision: 3, consentStatus: 'active', verified: true };
const config = { provider: 'huawei', revision: 4, mode: 'live', configured: true, fields: {}, hasSecrets: {} };
const draft = { id: '22222222-2222-4222-8222-222222222222', deviceId: device.id, userId: device.userId, provider: 'huawei', mode: 'dry_run', status: 'draft', revision: 1, configRevision: 4, deviceRevision: 3, title: 'Fixture title', body: 'Fixture body' };
const channel = { provider: 'huawei', appIdentifier: device.appIdentifier, configured: true, verificationReady: true };
function deferred(){ let resolve,reject; const promise = new Promise((a,b) => {resolve=a;reject=b;});return {promise,resolve,reject}; }
async function settle(action = () => {}){ await act(async () => { await action(); await new Promise(r => setTimeout(r,35)); }); }
function button(text){ return [...container.querySelectorAll('button')].find(x => x.textContent.trim() === text); }
async function click(text){ const el=button(text); assert.ok(el,text); await settle(()=>el.click()); }
async function mount(Component, props = {}, overrides = {}) {
 auth={ token: identity.token, user: { id: 11,role:2,status:1 }, isGuest:false }; calls=[]; refreshed=0; closed=0; created=[];
 api={ getPushDeliveryCapabilities:async()=>({data:{liveEnabled:true,policy:'single_device_service_only'}}),getPushChannels:async()=>({data:{configs:[config]}}),getPushRecipients:async()=>({data:{items:[device]}}),getPushDeliveries:async()=>({data:{items:[draft]}}),getPushDelivery:async()=>({data:draft}),...overrides };
 container=document.createElement('div');document.body.appendChild(container);root=createRoot(container);
 await settle(()=>root.render(React.createElement(Component,{identity,recipient:device,device,config,channel,organizerId:11,organizerName:'Fixture organizer',liveEnabled:true,delivery:draft,refresh:()=>refreshed++,saved:()=>refreshed++,close:()=>closed++,created:id=>created.push(id),...props})));
}
afterEach(async()=>{if(root)await settle(()=>root.unmount());root=null;container?.remove();});
after(()=>{antd.Form.useForm=originalUseForm;ports.forEach(c=>{c.port1.close();c.port2.close();});global.MessageChannel=NativeMessageChannel;dom.window.close();});
const count = method => calls.filter(c=>c[0]===method).length;

test('composer repeated submit is single-flight; uncertain retry preserves exact UUID request and content',async()=>{
 const pending=deferred();await mount(delivery.DeliveryComposer,{}, {createPushDelivery:()=>pending.promise});
 await settle(()=>form.setFieldsValue({title:'Fixture title',body:'Fixture body',mode:'dry_run'}));
 await settle(()=>{form.submit();form.submit();});assert.equal(count('createPushDelivery'),1);
 const input=calls.find(c=>c[0]==='createPushDelivery')[1][0];assert.equal(input.deviceId,device.id);
 await settle(()=>pending.reject(new Error('SECRET_ERROR')));assert.match(container.textContent,/只能用原请求标识/);assert.doesNotMatch(container.textContent,/SECRET_ERROR/);
 await settle(()=>form.submit());assert.equal(count('createPushDelivery'),1);
 api.createPushDelivery=async()=>({data:draft});await click('重试创建同一草稿');
 assert.deepEqual(calls.filter(c=>c[0]==='createPushDelivery')[1][1][0],input);assert.deepEqual(created,[draft.id]);
});

test('cancel composer suppresses late mutation result',async()=>{
 const pending=deferred();await mount(delivery.DeliveryComposer,{}, {createPushDelivery:()=>pending.promise});
 await settle(()=>form.setFieldsValue({title:'Fixture',body:'Body'}));await settle(()=>form.submit());await click('取消编辑');
 assert.equal(closed,1);await settle(()=>pending.resolve({data:draft}));assert.deepEqual(created,[]);
});

test('review requires explicit approval and blocks repeats after uncertain result',async()=>{
 const pending=deferred();await mount(delivery.DeliveryReview,{}, {approvePushDelivery:()=>pending.promise});
 assert.equal(button('批准这一次通知（10 分钟有效）').disabled,true);
 await settle(()=>container.querySelector('input[type=checkbox]').click());
 const approve=button('批准这一次通知（10 分钟有效）');await settle(()=>{approve.click();approve.click();});assert.equal(count('approvePushDelivery'),1);
 assert.deepEqual(calls[0][1],[draft.id,1]);await settle(()=>pending.reject(new Error('raw secret')));
 assert.equal(button('批准这一次通知（10 分钟有效）').disabled,true);assert.equal(button('取消该记录').disabled,true);
 await click('重新加载此记录');assert.equal(refreshed,1);assert.equal(count('executePushDelivery'),0);
});

test('expired, changed, claimed and unknown deliveries cannot execute',async()=>{
 await mount(delivery.DeliveryReview,{delivery:{...draft,status:'approved',approvalExpiresAt:new Date(Date.now()-1000).toISOString()}});
 assert.equal(button('执行一次本地模拟').disabled,true);
 for(const status of ['claimed','delivery_unknown']) {
  await settle(()=>root.render(React.createElement(delivery.DeliveryReview,{key:status,identity,delivery:{...draft,status},recipient:device,config,liveEnabled:true,refresh:()=>{}})));
  assert.equal(button('执行一次本地模拟'),undefined);assert.match(container.textContent,/禁止重试此记录/);
 }
 await settle(()=>root.render(React.createElement(delivery.DeliveryReview,{key:'stale',identity,delivery:{...draft,status:'approved',approvalExpiresAt:new Date(Date.now()+60000).toISOString()},recipient:{...device,revision:4},config,liveEnabled:true,refresh:()=>{}})));
 assert.equal(button('执行一次本地模拟').disabled,true);assert.equal(count('executePushDelivery'),0);
});

test('execution double click sends one request and unknown response is only refreshed',async()=>{
 const pending=deferred();await mount(delivery.DeliveryReview,{delivery:{...draft,status:'approved',approvalExpiresAt:new Date(Date.now()+60000).toISOString()}},{executePushDelivery:()=>pending.promise});
 const execute=button('执行一次本地模拟');await settle(()=>{execute.click();execute.click();});assert.equal(count('executePushDelivery'),1);
 await settle(()=>pending.resolve({data:{...draft,status:'delivery_unknown'}}));assert.equal(refreshed,1);assert.equal(count('executePushDelivery'),1);
});

test('enrollment cancel clears token and ignores stale completion; repeated submission is one request',async()=>{
 const pending=deferred();let original;
 await mount(notifications.Enrollment,{}, {enrollPushDevice:input=>{original=input;return pending.promise;}});
 await settle(()=>form.setFieldsValue({deviceToken:'synthetic-device-token',consent:true}));
 await settle(()=>{form.submit();form.submit();});assert.equal(count('enrollPushDevice'),1);
 await click('取消登记');assert.equal(original.deviceToken,'');assert.equal(form.getFieldValue('deviceToken'),undefined);
 await settle(()=>pending.resolve({data:device}));assert.equal(refreshed,0);
});

test('enrollment failure clears token and requires reload rather than replay',async()=>{
 await mount(notifications.Enrollment,{}, {enrollPushDevice:async()=>{throw new Error('token echo');}});
 await settle(()=>form.setFieldsValue({deviceToken:'synthetic-device-token',consent:true}));await settle(()=>form.submit());
 assert.equal(form.getFieldValue('deviceToken'),undefined);assert.equal(button('同意并登记设备').disabled,true);assert.doesNotMatch(container.textContent,/token echo/);
 await click('重新加载设备列表');assert.equal(refreshed,1);assert.equal(count('enrollPushDevice'),1);
});

test('verification accepts exactly eight digits and uses UUID device/challenge ids; uncertainty locks actions',async()=>{
 const challenge={id:'33333333-3333-4333-8333-333333333333',mode:'live',state:'sent',attemptsRemaining:5,expiresAt:new Date(Date.now()+60000).toISOString()};
 await mount(notifications.DeviceCard,{device:{...device,consentStatus:'pending',verified:false,challenge}},{confirmPushDevice:async()=>{throw new Error('code echo');}});
 assert.equal(container.querySelector('input[type=password]').maxLength,8);
 await settle(()=>form.setFieldsValue({code:'123456'}));await settle(()=>form.submit());assert.equal(count('confirmPushDevice'),0);
 await settle(()=>form.setFieldsValue({code:'12345678'}));await settle(()=>{form.submit();form.submit();});
 assert.equal(count('confirmPushDevice'),1);assert.deepEqual(calls[0][1],[device.id,{challengeId:challenge.id,code:'12345678'}]);
 assert.equal(form.getFieldValue('code'),undefined);assert.equal(button('撤回该主办方通知同意').disabled,true);
});

test('identity change suppresses late approval success',async()=>{
 const pending=deferred();await mount(delivery.DeliveryReview,{}, {approvePushDelivery:()=>pending.promise});
 await settle(()=>container.querySelector('input[type=checkbox]').click());await click('批准这一次通知（10 分钟有效）');
 auth={...auth,token:'new-session'};await settle(()=>pending.resolve({data:{...draft,status:'approved'}}));assert.equal(refreshed,0);
});

test('vivo template parameters match backend keyword, count and UTF-8 boundaries',()=>{
 assert.deepEqual(utils.parseVivoTemplate('approved','{"keywords1":"活动"}'),{templateId:'approved',templateParams:{keywords1:'活动'}});
 assert.throws(()=>utils.parseVivoTemplate('approved','{"title":"x"}'));
 assert.throws(()=>utils.parseVivoTemplate('approved',JSON.stringify({keywords1:'舞'.repeat(342)})));
 assert.throws(()=>utils.parseVivoTemplate('approved',JSON.stringify(Object.fromEntries(Array.from({length:33},(_,i)=>['keywords'+(i+1),'x'])))));
});

async function selectOption(label, optionText) {
 const input=container.querySelector(`[aria-label="${label}"]`);assert.ok(input,label);
 await settle(()=>input.dispatchEvent(new dom.window.MouseEvent('mousedown',{bubbles:true})));
 const option=[...document.querySelectorAll('.ant-select-item-option')].find(el=>el.textContent.includes(optionText));assert.ok(option,optionText);
 await settle(()=>option.click());
}

test('workspace newer record selection defeats a late older detail response',async()=>{
 const first=deferred(), second=deferred();
 const next={...draft,id:'44444444-4444-4444-8444-444444444444',title:'Newest record'};
 await mount(delivery.DeliveryWorkspace,{}, {getPushDeliveries:async()=>({data:{items:[draft,next]}}),getPushDelivery:id=>id===draft.id?first.promise:second.promise});
 const buttons=[...container.querySelectorAll('button')].filter(el=>el.textContent==='查看完整记录');
 await settle(()=>buttons[0].click());await settle(()=>buttons[1].click());
 await settle(()=>second.resolve({data:next}));assert.match(container.textContent,/Newest record/);
 await settle(()=>first.resolve({data:{...draft,title:'Stale detail must disappear'}}));
 assert.match(container.textContent,/Newest record/);assert.doesNotMatch(container.textContent,/Stale detail must disappear/);
});

test('organizer switching discards stale channel responses and canceled enrollment stays closed',async()=>{
 const first=deferred(),second=deferred();
 await mount(notifications.NotificationWorkspace,{}, {
  getPushDevices:async()=>({data:{items:[]}}), getOrganizers:async()=>({data:{list:[{id:11,name:'First organizer'},{id:12,name:'Second organizer'}]}}),
  getPushEnrollmentChannels:id=>id===11?first.promise:second.promise,
 });
 await selectOption('通知主办方','First organizer');await selectOption('通知主办方','Second organizer');
 await settle(()=>second.resolve({data:{items:[{...channel,appIdentifier:'cn.second.app'}],liveEnabled:false}}));
 await settle(()=>first.resolve({data:{items:[{...channel,appIdentifier:'cn.stale.app'}],liveEnabled:true}}));
 await selectOption('登记设备渠道','cn.second.app');assert.match(container.textContent,/cn.second.app/);assert.doesNotMatch(container.textContent,/cn.stale.app/);
 await click('取消登记');assert.equal(button('同意并登记设备'),undefined);
});

test('record cancellation is single-flight and never triggers execution',async()=>{
 const pending=deferred();await mount(delivery.DeliveryReview,{}, {cancelPushDelivery:()=>pending.promise});
 const cancel=button('取消该记录');await settle(()=>{cancel.click();cancel.click();});assert.equal(count('cancelPushDelivery'),1);
 await settle(()=>pending.resolve({data:{...draft,status:'canceled'}}));assert.equal(refreshed,1);assert.equal(count('executePushDelivery'),0);
});

test('live approval requires enabled runtime and verified consent',async()=>{
 await mount(delivery.DeliveryReview,{delivery:{...draft,mode:'live'},liveEnabled:false});
 await settle(()=>container.querySelector('input[type=checkbox]').click());assert.equal(button('批准这一次通知（10 分钟有效）').disabled,true);
 await settle(()=>root.render(React.createElement(delivery.DeliveryReview,{key:'unverified',identity,delivery:{...draft,mode:'live'},recipient:{...device,verified:false},config,liveEnabled:true,refresh:()=>{}})));
 await settle(()=>container.querySelector('input[type=checkbox]').click());assert.equal(button('批准这一次通知（10 分钟有效）').disabled,true);
 assert.equal(count('approvePushDelivery'),0);assert.equal(count('executePushDelivery'),0);
});
