import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import * as http2 from 'node:http2';
import { MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PushChannelModule } from '../push-channels/push-channel.module';
import { PushChannelController } from '../push-channels/push-channel.controller';
import { PushChannelService } from '../push-channels/push-channel.service';
import { NotificationDraftModule } from '../notification-drafts/notification-draft.module';
import { HuaweiAdapter } from './huawei.adapter';
import { ApnsAdapter } from './apns.adapter';
import { OppoAdapter } from './oppo.adapter';
import { VivoAdapter } from './vivo.adapter';
import { XiaomiAdapter } from './xiaomi.adapter';
import { HonorAdapter } from './honor.adapter';
import { LivePushTransport } from './live-push.transport';
import { PushTransportError, PushTransportRequest } from './push-adapter.types';

type ApnsRequest = Extract<PushTransportRequest, { kind: 'apns' }>;
type HuaweiRequest = Extract<PushTransportRequest, { kind: 'huawei_send' }>;
const apns = (): ApnsRequest => ({ kind: 'apns', environment: 'sandbox', deviceToken: 'aB'.repeat(32),
  authorization: 'syntheticHeader.syntheticClaims.syntheticSignature', topic: 'org.example.dance.fixture',
  attemptId: '10000000-0000-4000-8000-000000000001', body: '{"aps":{"alert":{"title":"活动提醒","body":"活动即将开始"}}}' });
const auth = (): Extract<PushTransportRequest, { kind: 'huawei_auth' }> => ({ kind: 'huawei_auth', clientId: '123456', clientSecret: 'synthetic+secret&=/%fixture' });
const huawei = (): HuaweiRequest => ({ kind: 'huawei_send', clientId: '123456', accessToken: 'synthetic-access-token+/_fixture==',
  body: JSON.stringify({ validate_only: false, message: { notification: { title: '活动提醒', body: '活动即将开始' },
    android: { ttl: '0s', notification: { click_action: { type: 3 }, channel_id: 'dance-reminders' } }, token: ['synthetic.device-token:fixture_123'] } }) });
const TIMESTAMP = '1790924400000';
const oppoAuth = (): Extract<PushTransportRequest, { kind: 'oppo_auth' }> => ({ kind: 'oppo_auth', appKey: 'syntheticAppKey', timestamp: TIMESTAMP, sign: 'a'.repeat(64) });
const oppo = (): Extract<PushTransportRequest, { kind: 'oppo_send' }> => ({ kind: 'oppo_send', authToken: 'synthetic+auth&=/fixture', message: JSON.stringify({
  target_type: 2, target_value: 'synthetic_oppo-device', verify_registration_id: true, notification: { app_message_id: apns().attemptId,
    style: 1, title: '活动提醒', content: '活动即将开始', click_action_type: 0, off_line: false, channel_id: 'service-channel', category: 'TODO', notify_level: 1 },
}) });
const vivoAuth = (): Extract<PushTransportRequest, { kind: 'vivo_oauth' }> => ({ kind: 'vivo_oauth', clientId: '654321', clientSecret: auth().clientSecret });
const vivo = (): Extract<PushTransportRequest, { kind: 'vivo_template_send' }> => ({ kind: 'vivo_template_send', appId: '654321', accessToken: 'syntheticVivoBearer', body: JSON.stringify({
  message: { templateNotification: { templateId: 'approved-template', templateParams: { keywords1: '活动提醒', keywords2: '18:00 + & check-in' }, clickAction: { type: 0 } } },
  options: { ttl: 30, sendOnline: true, appMessageId: apns().attemptId }, target: { token: ['synthetic-vivo-token'] },
}) });
const honorAuth = (): Extract<PushTransportRequest, { kind: 'honor_auth' }> => ({ kind: 'honor_auth', clientId: 'honor-client-id', clientSecret: auth().clientSecret });
const honor = (): Extract<PushTransportRequest, { kind: 'honor_send' }> => ({ kind: 'honor_send', appId: 'honor-app-id', accessToken: 'syntheticHonorBearer', timestamp: TIMESTAMP, body: JSON.stringify({
  android: { notification: { title: '活动提醒', body: '活动即将开始', clickAction: { type: 3 }, importance: 'NORMAL' } }, token: ['synthetic-honor-token'],
}) });
const xiaomi = (): Extract<PushTransportRequest, { kind: 'xiaomi_send' }> => ({ kind: 'xiaomi_send', appSecret: 'syntheticXiaomiSecret+&=/', fields: {
  registration_id: 'synthetic_xiaomi-device', restricted_package_name: 'org.example.dance.fixture', title: '活动+&提醒', description: '活动即将开始', payload: '{}',
  'extra.channel_id': 'service-channel', 'extra.notify_effect': '1', 'extra.only_send_once': '1',
} });
const androidRequests = () => [auth(), huawei(), oppoAuth(), oppo(), vivoAuth(), vivo(), honorAuth(), honor(), xiaomi()];
const isError = (kind: PushTransportError['kind']) => (error: unknown) => {
  assert.ok(error instanceof PushTransportError); assert.equal(error.kind, kind);
  assert.equal(error.message, `PUSH_TRANSPORT_${kind.toUpperCase()}`); assert.equal((error as any).cause, undefined); return true;
};
const noFetch: typeof fetch = async () => { throw new Error('unexpected fake fetch call'); };
const noConnect = (() => { throw new Error('unexpected fake HTTP/2 call'); }) as typeof http2.connect;
function fetchFixture(response: Response = new Response('{"code":"80000000"}', { status: 200 }), options: { enabled?: boolean; timeoutMs?: number } = { enabled: true }) {
  const calls: Array<{ url: unknown; init: RequestInit }> = [];
  let connections = 0;
  const transport = new LivePushTransport({ ...options, fetchImpl: async (url, init) => { calls.push({ url, init }); return response; },
    connectHttp2: (() => { connections++; throw new Error('unexpected fake connection'); }) as typeof http2.connect });
  return { transport, calls, connectionCount: () => connections };
}
class FakeStream extends EventEmitter {
  encoding: string | undefined; endedBody: string | undefined; destroyCount = 0;
  setEncoding(encoding: string) { this.encoding = encoding; return this; }
  end(body: string) { this.endedBody = body; return this; }
  destroy() { this.destroyCount++; return this; }
}
class FakeSession extends EventEmitter {
  stream = new FakeStream(); headers: Record<string, unknown> | undefined; destroyCount = 0;
  request(headers: Record<string, unknown>) { this.headers = headers; return this.stream; }
  destroy() { this.destroyCount++; return this; }
}
function http2Fixture(options: { enabled?: boolean; timeoutMs?: number } = { enabled: true }) {
  const session = new FakeSession(); const connections: Array<{ origin: unknown; options: unknown }> = []; let fetchCalls = 0;
  const transport = new LivePushTransport({ ...options,
    fetchImpl: async () => { fetchCalls++; throw new Error('unexpected fake fetch call'); },
    connectHttp2: ((origin: unknown, settings: unknown) => { connections.push({ origin, options: settings }); return session; }) as unknown as typeof http2.connect });
  return { transport, session, stream: session.stream, connections, fetchCount: () => fetchCalls };
}
const respond = (stream: FakeStream, body = '', status: unknown = 200) => { stream.emit('response', { ':status': status }); if (body) stream.emit('data', body); stream.emit('end'); };

// All HTTP clients are injected fakes. Neither global fetch nor http2.connect is used.
test('Live transport defaults to disabled before inspecting input or invoking either network dependency', async () => {
  let fetches = 0, connects = 0;
  const dependencies = { fetchImpl: (async () => { fetches++; throw new Error('must never fetch'); }) as typeof fetch,
    connectHttp2: (() => { connects++; throw new Error('must never connect'); }) as typeof http2.connect };
  const poisoned = Object.defineProperty({}, 'kind', { get: () => { throw new Error('input must not be read while disabled'); } });
  for (const enabled of [undefined, false, 'true', 1]) {
    const transport = new LivePushTransport({ ...dependencies, enabled: enabled as boolean });
    for (const value of [apns(), ...androidRequests(), poisoned, null, undefined]) await assert.rejects(transport.execute(value as any), isError('disabled'));
  }
  assert.equal(fetches, 0); assert.equal(connects, 0);
});

test('Live implementations stay unmounted and configuration exposes only list, logs, update and dry-run routes', () => {
  const live = [LivePushTransport, HuaweiAdapter, ApnsAdapter, OppoAdapter, VivoAdapter, XiaomiAdapter, HonorAdapter];
  for (const module of [PushChannelModule, NotificationDraftModule]) {
    for (const key of [MODULE_METADATA.IMPORTS, MODULE_METADATA.PROVIDERS, MODULE_METADATA.CONTROLLERS, MODULE_METADATA.EXPORTS]) {
      const entries = Reflect.getMetadata(key, module) || [];
      for (const implementation of live) assert.equal(entries.includes(implementation), false);
    }
  }
  const names = Object.getOwnPropertyNames(PushChannelController.prototype).filter(name => name !== 'constructor');
  assert.deepEqual(names.sort(), ['dryRun', 'list', 'logs', 'update']);
  const paths = names.map(name => Reflect.getMetadata(PATH_METADATA, PushChannelController.prototype[name]));
  assert.deepEqual(paths.sort(), ['/', ':provider', ':provider/dry-run', 'logs'].sort());
  for (const name of ['send', 'testSend', 'sendLive', 'liveSend']) {
    assert.equal(typeof PushChannelController.prototype[name], 'undefined'); assert.equal(typeof PushChannelService.prototype[name], 'undefined');
  }
});

test('Huawei OAuth uses the fixed official URL, form encoding, POST and redirect:error', async () => {
  const f = fetchFixture(new Response('{"access_token":"synthetic","expires_in":3600}', { status: 200 })); const request = auth();
  assert.deepEqual(await f.transport.execute(request), { status: 200, body: '{"access_token":"synthetic","expires_in":3600}' });
  assert.equal(f.calls.length, 1); assert.equal(f.connectionCount(), 0);
  const { url, init } = f.calls[0]; assert.equal(url, 'https://oauth-login.cloud.huawei.com/oauth2/v3/token');
  assert.deepEqual(init.headers, { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal(init.body, 'grant_type=client_credentials&client_id=123456&client_secret=synthetic%2Bsecret%26%3D%2F%25fixture');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body as string)), { grant_type: 'client_credentials', client_id: request.clientId, client_secret: request.clientSecret });
  assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error'); assert.ok(init.signal instanceof AbortSignal);
  // No caller-controlled agent, dispatcher, credentials, URL, redirect or TLS overrides.
  assert.deepEqual(Object.keys(init).sort(), ['body', 'headers', 'method', 'redirect', 'signal']);
});

test('Huawei send uses the fixed application path and only the validated single-device body', async () => {
  const f = fetchFixture(); const request = huawei(); const before = structuredClone(request); Object.freeze(request);
  assert.deepEqual(await f.transport.execute(request), { status: 200, body: '{"code":"80000000"}' });
  assert.equal(f.calls[0].url, 'https://push-api.cloud.huawei.com/v1/123456/messages:send');
  assert.deepEqual(f.calls[0].init.headers, { 'content-type': 'application/json', authorization: `Bearer ${request.accessToken}` });
  assert.equal(f.calls[0].init.body, request.body); assert.equal(f.calls[0].init.method, 'POST'); assert.equal(f.calls[0].init.redirect, 'error');
  assert.deepEqual(Object.keys(f.calls[0].init).sort(), ['body', 'headers', 'method', 'redirect', 'signal']); assert.deepEqual(request, before);
});

for (const entry of [
  { request: oppoAuth(), url: 'https://api-push-cn.heytapmobi.com/server/v1/auth',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, fields: { app_key: oppoAuth().appKey, timestamp: TIMESTAMP, sign: 'a'.repeat(64) } },
  { request: oppo(), url: 'https://api-push-cn.heytapmobi.com/server/v1/message/notification/unicast',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, fields: { auth_token: oppo().authToken, message: oppo().message } },
  { request: vivoAuth(), url: 'https://api-push.vivo.com.cn/v1/oauth2/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, fields: { grantType: 'client_credentials', clientId: vivoAuth().clientId, clientSecret: vivoAuth().clientSecret } },
  { request: vivo(), url: 'https://api-push.vivo.com.cn/v1/projects/654321/messages:send',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${vivo().accessToken}`, 'message-type': '4' }, body: vivo().body },
  { request: honorAuth(), url: 'https://iam.developer.honor.com/auth/realms/developer/protocol/openid-connect/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, fields: { grant_type: 'client_credentials', client_id: honorAuth().clientId, client_secret: honorAuth().clientSecret } },
  { request: honor(), url: 'https://push-api.cloud.hihonor.com/api/v1/honor-app-id/sendMessage',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${honor().accessToken}`, timestamp: TIMESTAMP }, body: honor().body },
  { request: xiaomi(), url: 'https://api.xmpush.xiaomi.com/v3/message/regid',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `key=${xiaomi().appSecret}` }, fields: xiaomi().fields },
]) {
  test(`${entry.request.kind} has an exact fixed URL, verb, auth placement and current wire format`, async () => {
    const f = fetchFixture(); const before = structuredClone(entry.request);
    await f.transport.execute(entry.request); assert.equal(f.calls.length, 1); assert.equal(f.connectionCount(), 0);
    const { url, init } = f.calls[0]; assert.equal(url, entry.url); assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error');
    assert.deepEqual(init.headers, entry.headers); assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(Object.keys(init).sort(), ['body', 'headers', 'method', 'redirect', 'signal']);
    if ('fields' in entry) {
      assert.equal(init.body, new URLSearchParams(entry.fields).toString());
      assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body as string)), entry.fields);
    } else assert.equal(init.body, entry.body);
    assert.deepEqual(entry.request, before);
  });
}

test('OPPO auth_token is form-encoded in the body and never becomes a header or URL query', async () => {
  const f = fetchFixture(); const request = oppo(); await f.transport.execute(request);
  const { url, init } = f.calls[0]; assert.equal(new URL(url as string).search, '');
  assert.equal(new URL(url as string).pathname, '/server/v1/message/notification/unicast');
  assert.equal((init.headers as Record<string, string>).auth_token, undefined);
  assert.equal((init.headers as Record<string, string>).authorization, undefined);
  assert.ok((init.body as string).startsWith('auth_token=synthetic%2Bauth%26%3D%2Ffixture&message='));
  assert.equal(new URLSearchParams(init.body as string).get('message'), request.message);
});

test('New Android transports reject path/header injection, invalid timestamps and legacy request variants', async () => {
  const f = fetchFixture();
  for (const request of androidRequests()) {
    const value = request as any;
    for (const key of ['clientId', 'appId', 'appKey', 'clientSecret', 'accessToken', 'authToken', 'appSecret']) {
      if (key in value) await assert.rejects(f.transport.execute({ ...value, [key]: `${value[key]}\r\nx-header: injected` }), isError('invalid_request'));
    }
  }
  for (const create of [honor, vivo, honorAuth, vivoAuth]) {
    const value = create() as any; const key = 'appId' in value ? 'appId' : 'clientId';
    for (const id of ['../other-app', '123/../../other', 'https://invalid.example', 'app?id=evil', 'a'.repeat(129)])
      await assert.rejects(f.transport.execute({ ...value, [key]: id }), isError('invalid_request'));
  }
  for (const create of [oppoAuth, honor]) {
    for (const timestamp of ['', '123', '12345678901234', 1790924400000, `${TIMESTAMP}\r\nx: injected`])
      await assert.rejects(f.transport.execute({ ...create(), timestamp } as any), isError('invalid_request'));
  }
  for (const sign of ['', 'a'.repeat(63), 'a'.repeat(65), 'G'.repeat(64), 'A'.repeat(64), 'a'.repeat(63) + '\n'])
    await assert.rejects(f.transport.execute({ ...oppoAuth(), sign }), isError('invalid_request'));
  for (const request of [{ kind: 'vivo_auth', appId: 123456 }, { kind: 'vivo_send', authToken: 'synthetic', body: '{}' },
    { ...oppo(), headers: { auth_token: oppo().authToken } }, { ...vivo(), appId: 'not-numeric' }])
    await assert.rejects(f.transport.execute(request as any), isError('invalid_request'));
  assert.equal(f.calls.length, 0);
});

test('OPPO transport rejects broadcast targets, arbitrary navigation, marketing and offline retention', async () => {
  const f = fetchFixture();
  const mutations: Array<(body: any) => void> = [
    body => { body.target_type = 1; }, body => { body.target_value = 'one,two'; }, body => { body.verify_registration_id = false; },
    body => { body.notification.style = 2; }, body => { body.notification.title = 't'.repeat(51); }, body => { body.notification.content = 'b'.repeat(51); },
    body => { body.notification.click_action_type = 1; }, body => { body.notification.click_action_url = 'https://invalid.example'; },
    body => { body.notification.off_line = true; }, body => { body.notification.channel_id = ''; }, body => { body.notification.category = 'MARKETING'; },
    body => { body.notification.notify_level = 2; }, body => { body.notification.app_message_id = 'invalid'; }, body => { body.callback = 'https://invalid.example'; },
  ];
  for (const mutate of mutations) { const value = oppo(), body = JSON.parse(value.message); mutate(body); value.message = JSON.stringify(body); await assert.rejects(f.transport.execute(value), isError('invalid_request')); }
  assert.equal(f.calls.length, 0);
});

test('vivo transport permits only an approved template-shaped, one-device, online message', async () => {
  const f = fetchFixture();
  const mutations: Array<(body: any) => void> = [
    body => { body.target.token.push('second-device'); }, body => { body.target.token = []; }, body => { body.target.token = 'single-device'; },
    body => { body.options.ttl = 0; }, body => { body.options.ttl = 86400; }, body => { body.options.sendOnline = false; },
    body => { body.options.appMessageId = 'invalid'; }, body => { body.message.notification = { title: 'arbitrary', body: 'content' }; },
    body => { body.message.templateNotification.templateId = ''; }, body => { body.message.templateNotification.clickAction.type = 1; },
    body => { body.message.templateNotification.clickAction.url = 'https://invalid.example'; },
    body => { body.message.templateNotification.templateParams = []; }, body => { body.message.templateNotification.templateParams.keywords0 = 'invalid'; },
    body => { body.message.templateNotification.templateParams.keywords1 = '界'.repeat(342); },
    body => { body.message.templateNotification.templateParams = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`keywords${i + 1}`, 'x'])); },
    body => { body.message.templateNotification.templateParams.url = 'https://invalid.example'; },
  ];
  for (const mutate of mutations) { const value = vivo(), body = JSON.parse(value.body); mutate(body); value.body = JSON.stringify(body); await assert.rejects(f.transport.execute(value), isError('invalid_request')); }
  assert.equal(f.calls.length, 0);
});

test('Honor transport preserves its documented payload shape without guessed TTL or navigation fields', async () => {
  const f = fetchFixture();
  const mutations: Array<(body: any) => void> = [
    body => { body.token.push('second-device'); }, body => { body.token = []; }, body => { body.token = ['bad-token\r\nx: injected']; },
    body => { body.android.ttl = '0s'; }, body => { body.android.notification.importance = 'HIGH'; },
    body => { body.android.notification.clickAction.type = 1; }, body => { body.android.notification.clickAction.intent = 'untrusted'; },
    body => { body.android.notification.title = 't'.repeat(121); }, body => { body.android.notification.body = '界'.repeat(1500); },
    body => { body.android.notification.channel_id = 'unverified-channel'; }, body => { body.callback = 'https://invalid.example'; },
  ];
  for (const mutate of mutations) { const value = honor(), body = JSON.parse(value.body); mutate(body); value.body = JSON.stringify(body); await assert.rejects(f.transport.execute(value), isError('invalid_request')); }
  assert.equal(f.calls.length, 0);
});

test('Xiaomi transport bounds text and allows only single-device service-channel launch-app fields', async () => {
  const f = fetchFixture();
  const mutations: Array<(value: ReturnType<typeof xiaomi>) => void> = [
    value => { value.fields.registration_id = 'one,two'; }, value => { value.fields.registration_id = ''; },
    value => { value.fields.restricted_package_name = 'cn.example\r\nx: injected'; }, value => { value.fields.title = 't'.repeat(50); },
    value => { value.fields.description = 'b'.repeat(128); }, value => { value.fields.payload = '{"url":"https://invalid.example"}'; },
    value => { value.fields['extra.channel_id'] = ''; }, value => { value.fields['extra.notify_effect'] = '2'; },
    value => { value.fields['extra.only_send_once'] = '0'; }, value => { value.fields['extra.web_uri'] = 'https://invalid.example'; },
    value => { value.fields.time_to_live = '86400000'; },
  ];
  for (const mutate of mutations) { const value = xiaomi(); mutate(value); await assert.rejects(f.transport.execute(value), isError('invalid_request')); }
  assert.equal(f.calls.length, 0);
  const valid = xiaomi(); valid.fields.registration_id = 'synthetic-token~valid'; valid.fields.title = 't'.repeat(49); valid.fields.description = 'b'.repeat(127);
  await f.transport.execute(valid); assert.equal(f.calls.length, 1);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(f.calls[0].init.body as string)), valid.fields);
});

test('APNs uses fixed sandbox/production origins, strict certificate validation and non-retry headers', async () => {
  for (const [environment, origin] of [['sandbox', 'https://api.sandbox.push.apple.com'], ['production', 'https://api.push.apple.com']] as const) {
    const f = http2Fixture(); const request = apns(); request.environment = environment;
    const pending = f.transport.execute(request); assert.equal(f.fetchCount(), 0);
    assert.deepEqual(f.connections, [{ origin, options: { minVersion: 'TLSv1.2', rejectUnauthorized: true } }]);
    assert.deepEqual(f.session.headers, { ':method': 'POST', ':path': `/3/device/${request.deviceToken}`, 'content-type': 'application/json',
      authorization: `bearer ${request.authorization}`, 'apns-topic': request.topic, 'apns-push-type': 'alert',
      'apns-priority': '5', 'apns-expiration': '0', 'apns-id': request.attemptId });
    assert.equal(f.stream.endedBody, request.body); assert.equal(f.stream.encoding, 'utf8');
    respond(f.stream); assert.deepEqual(await pending, { status: 200, body: '' });
    assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1);
  }
});

test('Live transport rejects unknown request options and CRLF or arbitrary URL/path values before either dependency', async () => {
  let networkCalls = 0;
  const transport = new LivePushTransport({ enabled: true, fetchImpl: async () => { networkCalls++; throw new Error('must not fetch'); },
    connectHttp2: (() => { networkCalls++; throw new Error('must not connect'); }) as typeof http2.connect });
  const invalid: any[] = [null, undefined, [], {}, { kind: 'https://invalid.example' }];
  for (const original of [apns(), ...androidRequests()]) {
    for (const [key, value] of Object.entries({ url: 'https://invalid.example', endpoint: 'https://invalid.example', headers: { x: 'evil' },
      method: 'GET', path: '/arbitrary', redirect: 'follow', dispatcher: {}, agent: {}, rejectUnauthorized: false, timeoutMs: 0, proxy: 'https://invalid.example' })) {
      invalid.push({ ...original, [key]: value });
    }
  }
  const mutations: Array<[() => any, string, unknown]> = [
    [apns, 'environment', 'https://invalid.example'], [apns, 'environment', 'sandbox\r\nx: injected'], [apns, 'environment', 'constructor'],
    [apns, 'deviceToken', '../devices'], [apns, 'deviceToken', 'ab\r\nx: injected'], [apns, 'deviceToken', 'a'],
    [apns, 'topic', 'cn.example\r\nx: injected'], [apns, 'topic', '../topic'], [apns, 'authorization', 'a.b.c\r\nx: injected'],
    [apns, 'authorization', 'Bearer token'], [apns, 'authorization', 'a'.repeat(4097)], [apns, 'attemptId', 'not-a-uuid'],
    [apns, 'body', 'x'.repeat(4097)], [apns, 'body', null], [auth, 'clientId', '../apps'], [auth, 'clientId', 'https://invalid.example'],
    [auth, 'clientId', '123\r\nx: injected'], [auth, 'clientSecret', 'secret\r\nx: injected'], [auth, 'clientSecret', 'a b'],
    [auth, 'clientSecret', ''], [auth, 'clientSecret', 's'.repeat(4097)], [huawei, 'clientId', '123/../../other'],
    [huawei, 'clientId', '123\r\nx: injected'], [huawei, 'accessToken', 'token\r\nx: injected'], [huawei, 'accessToken', 'a b'],
    [huawei, 'accessToken', ''], [huawei, 'accessToken', 't'.repeat(8193)], [huawei, 'body', 'x'.repeat(8193)],
  ];
  for (const [create, field, value] of mutations) invalid.push({ ...create(), [field]: value });
  for (const value of invalid) await assert.rejects(transport.execute(value), isError('invalid_request'));
  assert.equal(networkCalls, 0);
});

test('Live APNs validates nested payload allowlists and serialized UTF-8 size before connecting', async () => {
  const invalid: unknown[] = [null, [], {}, { aps: [] }, { aps: { alert: { title: 't', body: 'b', url: 'https://invalid.example' } } },
    { aps: { alert: { title: 't', body: 'b' }, 'content-available': 1 } }, { aps: { alert: { title: 't', body: 'b' } }, extra: true },
    { aps: { alert: { title: 't', body: 'b' }, sound: 'arbitrary' } }, { aps: { alert: { title: '', body: 'b' } } },
    { aps: { alert: { title: 't', body: 'b'.repeat(2001) } } }, { aps: { alert: { title: 't', body: '界'.repeat(1500) } } }];
  const f = http2Fixture();
  for (const body of invalid) await assert.rejects(f.transport.execute({ ...apns(), body: JSON.stringify(body) }), isError('invalid_request'));
  await assert.rejects(f.transport.execute({ ...apns(), body: '{invalid' }), isError('invalid_request')); assert.equal(f.connections.length, 0);
  const request = apns(); const body = JSON.parse(request.body); body.aps.sound = 'default'; request.body = JSON.stringify(body);
  const pending = f.transport.execute(request); respond(f.stream); assert.equal((await pending).status, 200);
});

test('Live Huawei rejects multiple tokens, navigation intents, delayed TTL and arbitrary payload fields', async () => {
  const f = fetchFixture();
  const mutations: Array<(value: any) => void> = [
    value => { value.validate_only = true; }, value => { value.message.token.push('second-device'); }, value => { value.message.token = []; },
    value => { value.message.token = 'synthetic-device'; }, value => { value.message.token = ['token\r\nx: injected']; },
    value => { value.message.notification.url = 'https://invalid.example'; }, value => { value.message.notification.title = ' '; },
    value => { value.message.notification.body = 'b'.repeat(2001); }, value => { value.message.notification.body = '界'.repeat(1500); },
    value => { value.message.data = '{"url":"https://invalid.example"}'; }, value => { value.message.android.ttl = '1s'; },
    value => { value.message.android.urgency = 'HIGH'; }, value => { value.message.android.notification.click_action.type = 1; },
    value => { value.message.android.notification.click_action.intent = 'untrusted'; }, value => { value.message.android.notification.channel_id = 'id\r\nx: injected'; },
    value => { value.message.android.notification.image = 'https://invalid.example'; }, value => { value.override = true; },
  ];
  for (const mutate of mutations) { const request = huawei(), body = JSON.parse(request.body); mutate(body); request.body = JSON.stringify(body); await assert.rejects(f.transport.execute(request), isError('invalid_request')); }
  for (const body of ['', '{invalid', 'null', '[]', '{}']) await assert.rejects(f.transport.execute({ ...huawei(), body }), isError('invalid_request'));
  assert.equal(f.calls.length, 0); assert.equal(f.connectionCount(), 0);
});

test('HTTP fetch reads at most 16 KiB, aborts/cancels oversized bodies and counts UTF-8 bytes', async () => {
  for (const size of [16383, 16384]) {
    const body = '界'.repeat(Math.floor(size / 3)) + 'a'.repeat(size % 3); const f = fetchFixture(new Response(body));
    assert.deepEqual(await f.transport.execute(auth()), { status: 200, body }); assert.equal(f.calls[0].init.signal.aborted, false);
  }
  let reads = 0, cancels = 0;
  const reader = { read: async () => { reads++; return { done: false, value: new Uint8Array(reads === 1 ? 8192 : 8193) }; }, cancel: async () => { cancels++; } };
  const f = fetchFixture({ status: 200, body: { getReader: () => reader } } as unknown as Response);
  await assert.rejects(f.transport.execute(auth()), isError('oversized_response'));
  assert.equal(reads, 2); assert.equal(cancels, 1); assert.equal(f.calls[0].init.signal.aborted, true);
});

test('HTTP fetch decodes split multibyte characters and permits an empty response body', async () => {
  const bytes = new TextEncoder().encode('活动'); let reads = 0;
  const chunks = [bytes.slice(0, 1), bytes.slice(1, 4), bytes.slice(4)];
  const reader = { read: async () => reads < chunks.length ? { done: false, value: chunks[reads++] } : { done: true }, cancel: async () => undefined };
  const f = fetchFixture({ status: 200, body: { getReader: () => reader } } as unknown as Response);
  assert.deepEqual(await f.transport.execute(auth()), { status: 200, body: '活动' });
  const empty = fetchFixture({ status: 204, body: null } as Response); assert.deepEqual(await empty.transport.execute(auth()), { status: 204, body: '' });
});

test('HTTP fetch timeouts default to 10 seconds, clamp invalid values and abort without real waits', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const timeoutMs of [undefined, 0, -1, 10001, Infinity, NaN, 0.5, 1, 9999, 10000]) {
    let signal: AbortSignal | undefined; let requests = 0;
    const transport = new LivePushTransport({ enabled: true, timeoutMs, connectHttp2: noConnect,
      fetchImpl: async (_url, init) => { requests++; signal = init.signal; return new Promise<Response>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('private-timeout-details')), { once: true })); } });
    const expected = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 10000 ? timeoutMs : 10000;
    const pending = assert.rejects(transport.execute(auth()), isError('network'));
    t.mock.timers.tick(expected - 1); assert.equal(signal.aborted, false); t.mock.timers.tick(1);
    await pending; assert.equal(signal.aborted, true); assert.equal(requests, 1);
  }
});

test('HTTP fetch retains the timeout through response-body reads rather than only response headers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal: AbortSignal, reads = 0;
  const transport = new LivePushTransport({ enabled: true, connectHttp2: noConnect, fetchImpl: async (_url, init) => {
    signal = init.signal;
    return { status: 200, body: { getReader: () => ({ read: async () => {
      reads++;
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('private-stream-timeout')), { once: true }));
    } }) } } as unknown as Response;
  } });
  const pending = assert.rejects(transport.execute(huawei()), isError('network'));
  await Promise.resolve(); assert.equal(reads, 1);
  t.mock.timers.tick(9999); assert.equal(signal.aborted, false); t.mock.timers.tick(1);
  await pending; assert.equal(signal.aborted, true); assert.equal(reads, 1);
});

test('HTTP fetch clears its timeout on success or failure and sanitizes redirect/network/reader errors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const success = fetchFixture(); await success.transport.execute(auth()); t.mock.timers.tick(10000);
  assert.equal(success.calls[0].init.signal.aborted, false);
  for (const scenario of ['fetch', 'reader']) {
    let signal: AbortSignal;
    const transport = new LivePushTransport({ enabled: true, connectHttp2: noConnect, fetchImpl: async (_url, init) => {
      signal = init.signal;
      if (scenario === 'fetch') throw new Error('raw-token-secret-redirect-location');
      return { status: 200, body: { getReader: () => ({ read: async () => { throw new Error('raw-token-secret-read-error'); } }) } } as unknown as Response;
    } });
    await assert.rejects(transport.execute(huawei()), isError('network')); t.mock.timers.tick(10000); assert.equal(signal.aborted, false);
  }
});

test('HTTP fetch rejects malformed HTTP status values rather than returning unvalidated responses', async () => {
  for (const status of [undefined, null, '200', NaN, Infinity, 99, 600, 200.5]) {
    const f = fetchFixture({ status, body: null } as Response); await assert.rejects(f.transport.execute(auth()), isError('network'));
  }
});

test('HTTP/2 accepts an exactly 16 KiB response and destroys stream and session after completion', async () => {
  const f = http2Fixture(); const pending = f.transport.execute(apns()); const body = '界'.repeat(5461) + 'a';
  assert.equal(Buffer.byteLength(body), 16384); respond(f.stream, body, 400);
  assert.deepEqual(await pending, { status: 400, body }); assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1);
});

test('HTTP/2 rejects oversized response bytes, disposes both resources and settles only once', async () => {
  const f = http2Fixture(); const pending = assert.rejects(f.transport.execute(apns()), isError('oversized_response'));
  f.stream.emit('response', { ':status': 200 }); f.stream.emit('data', '界'.repeat(5462));
  f.stream.emit('end'); f.stream.emit('error', new Error('raw-token-after-settlement')); f.session.emit('goaway');
  await pending; assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1);
});

test('HTTP/2 socket errors, GOAWAY, reset, aborted streams and premature close are uncertain with cleanup', async () => {
  for (const [target, event] of [['session', 'error'], ['session', 'goaway'], ['session', 'close'], ['stream', 'error'], ['stream', 'aborted'], ['stream', 'close']] as const) {
    const f = http2Fixture(); const pending = assert.rejects(f.transport.execute(apns()), isError('network'));
    f.stream.emit('response', { ':status': 200 }); f[target].emit(event, new Error('raw-private-reset-or-provider-error'));
    await pending; assert.equal(f.connections.length, 1); assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1);
  }
});

test('HTTP/2 rejects missing or invalid status and disposes partial response resources', async () => {
  for (const status of [undefined, 0, 99, 600, 200.5, 'untrusted-status']) {
    const f = http2Fixture(); const pending = assert.rejects(f.transport.execute(apns()), isError('network'));
    f.stream.emit('response', { ':status': status }); f.stream.emit('data', 'raw-private-response'); f.stream.emit('end'); await pending; assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1);
  }
});

test('HTTP/2 defaults to a 10-second timeout and cleans up without waiting in real time', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const timeoutMs of [undefined, 0, -1, 10001, 0.5, 1, 5000, 10000]) {
    const f = http2Fixture({ enabled: true, timeoutMs }); const pending = assert.rejects(f.transport.execute(apns()), isError('network'));
    const expected = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 10000 ? timeoutMs : 10000;
    t.mock.timers.tick(expected - 1); assert.equal(f.stream.destroyCount, 0); t.mock.timers.tick(1);
    await pending; assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1); assert.equal(f.connections.length, 1);
  }
});

test('HTTP/2 clears timeout after response and hides synchronous connect/request errors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = http2Fixture(); const pending = f.transport.execute(apns()); respond(f.stream); await pending;
  t.mock.timers.tick(10000); assert.equal(f.stream.destroyCount, 1); assert.equal(f.session.destroyCount, 1);
  const connectFailure = new LivePushTransport({ enabled: true, fetchImpl: noFetch, connectHttp2: (() => { throw new Error('raw-private-connect-error'); }) as typeof http2.connect });
  await assert.rejects(connectFailure.execute(apns()), isError('network'));
  const requestFailure = http2Fixture(); requestFailure.session.request = () => { throw new Error('raw-private-request-error'); };
  await assert.rejects(requestFailure.transport.execute(apns()), isError('network')); assert.equal(requestFailure.session.destroyCount, 1);
});
