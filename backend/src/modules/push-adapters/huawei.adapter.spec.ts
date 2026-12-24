import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HuaweiAdapter } from './huawei.adapter';
import { HuaweiAdapterInput, PushOutcome, PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse } from './push-adapter.types';

// Synthetic fixtures only. No credential, endpoint, device or transport is live.
const INITIAL_TIME = Date.parse('2026-10-02T07:00:00.000Z');
const SECRET = 'synthetic-client-secret+&=/fixture';
const BEARER = 'synthetic-access-token+/_fixture==';
const input = (): HuaweiAdapterInput => ({
  organizerId: 101, configRevision: 1, attemptId: '10000000-0000-4000-8000-000000000001',
  provider: 'huawei', deviceToken: 'synthetic.device-token:fixture_123',
  content: { title: '活动提醒', body: '你的活动即将开始' },
  credentials: { appId: '123456', packageName: 'org.example.dance.fixture', appSecret: SECRET, channelId: 'dance-reminders' },
});
const authResponse = (accessToken = BEARER, expiresIn: unknown = 3600): PushTransportResponse => ({ status: 200, body: JSON.stringify({ access_token: accessToken, expires_in: expiresIn }) });
const acceptedResponse = (): PushTransportResponse => ({ status: 200, body: '{"code":"80000000","msg":"Success"}' });
const result = (state: PushOutcome['state'], code: string): PushOutcome => ({ state, code, retryAutomatically: false, invalidToken: false });
function fixture(sendResponse: PushTransportResponse = acceptedResponse(), auth = authResponse()) {
  let now = INITIAL_TIME;
  const calls: PushTransportRequest[] = [];
  const transport: PushTransport = { execute: async request => {
    calls.push(request); assert.ok(request.kind === 'huawei_auth' || request.kind === 'huawei_send');
    return request.kind === 'huawei_auth' ? auth : sendResponse;
  } };
  return { calls, transport, adapter: new HuaweiAdapter(transport, () => now), setNow: (value: number) => { now = value; },
    authCalls: () => calls.filter(call => call.kind === 'huawei_auth'), sendCalls: () => calls.filter(call => call.kind === 'huawei_send') };
}
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('Huawei obtains OAuth credentials and constructs exactly one immediate launch-app notification', async () => {
  const f = fixture(); const value = input();
  assert.deepEqual(await f.adapter.send(value), result('provider_accepted', 'HUAWEI_ACCEPTED'));
  assert.deepEqual(f.calls, [
    { kind: 'huawei_auth', clientId: value.credentials.appId, clientSecret: SECRET },
    { kind: 'huawei_send', clientId: value.credentials.appId, accessToken: BEARER, body: JSON.stringify({ validate_only: false, message: {
      notification: { title: value.content.title, body: value.content.body },
      android: { ttl: '0s', notification: { click_action: { type: 3 }, channel_id: 'dance-reminders' } }, token: [value.deviceToken],
    } }) },
  ]);
});

test('Huawei allowlists fields, preserves input and never forwards caller URLs, data or Android options', async () => {
  const f = fixture(); const value = input(); delete value.credentials.channelId;
  Object.assign(value, { endpoint: 'https://invalid.example', url: 'https://invalid.example', validate_only: true, token: ['second-device'] });
  Object.assign(value.content, { url: 'https://invalid.example', data: { token: 'second-device' } });
  Object.assign(value.credentials, { android: { ttl: '86400s', notification: { click_action: { type: 1, intent: 'untrusted' } } } });
  const original = structuredClone(value); Object.freeze(value.content); Object.freeze(value.credentials); Object.freeze(value);
  assert.equal((await f.adapter.send(value)).state, 'provider_accepted');
  assert.deepEqual(JSON.parse(f.sendCalls()[0].body), { validate_only: false, message: {
    notification: { title: value.content.title, body: value.content.body },
    android: { ttl: '0s', notification: { click_action: { type: 3 } } }, token: [value.deviceToken],
  } });
  assert.deepEqual(value, original);
});

test('Huawei rejects invalid inputs, path traversal, CRLF and invalid config before authentication', async () => {
  const f = fixture();
  const mutations: Array<(value: any) => void> = [
    value => { value.organizerId = 0; }, value => { value.organizerId = 1.5; }, value => { value.configRevision = 0; },
    value => { value.attemptId += '\r\nx-header: injected'; }, value => { value.provider = 'harmonyos'; },
    value => { value.content = null; }, value => { value.content.title = ''; }, value => { value.content.title = ' '.repeat(2); },
    value => { value.content.title = 't'.repeat(121); }, value => { value.content.body = 'b'.repeat(2001); },
    value => { value.deviceToken = ''; }, value => { value.deviceToken = '../devices'; }, value => { value.deviceToken += '\r\nx: injected'; },
    value => { value.deviceToken = 't'.repeat(2049); }, value => { value.credentials = null; },
    value => { value.credentials.appId = '../other-app'; }, value => { value.credentials.appId = 'https://invalid.example'; },
    value => { value.credentials.appId += '\r\nx: injected'; }, value => { value.credentials.packageName = ''; },
    value => { value.credentials.packageName = 'p'.repeat(129); }, value => { value.credentials.channelId = 'channel\r\nx: injected'; },
    value => { value.credentials.channelId = null; }, value => { value.credentials.appSecret = ''; },
    value => { value.credentials.appSecret = 'a b'; }, value => { value.credentials.appSecret = 'secret\r\nx: injected'; },
    value => { value.credentials.appSecret = 's'.repeat(4097); },
  ];
  for (const mutate of mutations) { const value = input(); mutate(value); assert.equal((await f.adapter.send(value)).state, 'not_sent'); }
  for (const value of [null, undefined, {}, []]) assert.equal((await f.adapter.send(value as any)).state, 'not_sent');
  assert.equal(f.calls.length, 0);
});

test('Huawei enforces the 4096-byte UTF-8 payload boundary excluding only the token list', async () => {
  const f = fixture(); const value = input(); value.content = { title: 't', body: '' };
  const empty = { validate_only: false, message: { notification: value.content,
    android: { ttl: '0s', notification: { click_action: { type: 3 }, channel_id: 'dance-reminders' } }, token: [] } };
  const available = 4096 - Buffer.byteLength(JSON.stringify(empty));
  value.content.body = '界'.repeat(Math.floor(available / 3)) + 'a'.repeat(available % 3);
  assert.ok(value.content.body.length <= 2000);
  assert.equal((await f.adapter.send(value)).state, 'provider_accepted');
  const sent = JSON.parse(f.sendCalls()[0].body); sent.message.token = [];
  assert.equal(Buffer.byteLength(JSON.stringify(sent)), 4096);
  value.content.body += 'a'; assert.deepEqual(await f.adapter.send(value), result('not_sent', 'HUAWEI_PAYLOAD_TOO_LARGE'));
  value.content = { title: 't'.repeat(120), body: '"'.repeat(2000) };
  assert.equal((await f.adapter.send(value)).code, 'HUAWEI_PAYLOAD_TOO_LARGE');
  assert.equal(f.authCalls().length, 1); assert.equal(f.sendCalls().length, 1);
});

test('Huawei authentication cache isolates tenant, revision, application, package and secret rotation', async () => {
  const f = fixture(); await f.adapter.send(input()); await f.adapter.send(input()); assert.equal(f.authCalls().length, 1);
  const changes: Array<(value: HuaweiAdapterInput) => void> = [
    value => { value.organizerId++; }, value => { value.configRevision++; }, value => { value.credentials.appId = '654321'; },
    value => { value.credentials.packageName = 'org.example.dance.other'; }, value => { value.credentials.appSecret = 'rotated-synthetic-secret'; },
  ];
  for (let i = 0; i < changes.length; i++) { const value = input(); changes[i](value); await f.adapter.send(value); assert.equal(f.authCalls().length, i + 2); }
  await f.adapter.send(input()); assert.equal(f.authCalls().length, 6);
  const changedTarget = input(); changedTarget.deviceToken = 'other-token'; changedTarget.credentials.channelId = 'other-channel';
  changedTarget.content = { title: 'another', body: 'notification' }; await f.adapter.send(changedTarget);
  assert.equal(f.authCalls().length, 6);
});

test('Huawei bearer cache respects refresh skew, maximum local TTL and the exact expiry boundary', async () => {
  for (const [ttl, cacheMs] of [[61, 1000], [3600, 3540000], [86400, 3540000], ['3600', 3540000]] as const) {
    const f = fixture(acceptedResponse(), authResponse(BEARER, ttl)); await f.adapter.send(input());
    f.setNow(INITIAL_TIME + cacheMs - 1); await f.adapter.send(input()); assert.equal(f.authCalls().length, 1);
    f.setNow(INITIAL_TIME + cacheMs); await f.adapter.send(input()); assert.equal(f.authCalls().length, 2);
  }
});

test('Huawei invalid clocks fail before authentication or cached token use', async () => {
  const f = fixture(); await f.adapter.send(input());
  for (const now of [-1, NaN, Infinity, -Infinity]) { f.setNow(now); assert.deepEqual(await f.adapter.send(input()), result('not_sent', 'HUAWEI_CLOCK_INVALID')); }
  assert.equal(f.authCalls().length, 1); assert.equal(f.sendCalls().length, 1);
});

test('Huawei discards future-dated bearer cache entries after clock rollback', async () => {
  const f = fixture(); await f.adapter.send(input());
  f.setNow(INITIAL_TIME - 1000); await f.adapter.send(input()); assert.equal(f.authCalls().length, 2);
  await f.adapter.send(input()); assert.equal(f.authCalls().length, 2);
});

test('Huawei invalid clock after OAuth completes prevents sending or caching the issued bearer', async () => {
  for (const invalid of [-1, NaN, Infinity]) {
    let now = INITIAL_TIME, authCalls = 0, sendCalls = 0;
    const waiting = deferred<PushTransportResponse>();
    const adapter = new HuaweiAdapter({ execute: async request => {
      if (request.kind === 'huawei_auth') return ++authCalls === 1 ? waiting.promise : authResponse();
      sendCalls++; return acceptedResponse();
    } }, () => now);
    const pending = adapter.send(input()); now = invalid; waiting.resolve(authResponse());
    assert.deepEqual(await pending, result('not_sent', 'HUAWEI_CLOCK_INVALID')); assert.equal(sendCalls, 0);
    now = INITIAL_TIME; assert.equal((await adapter.send(input())).state, 'provider_accepted');
    assert.equal(authCalls, 2); assert.equal(sendCalls, 1);
  }
});

test('Huawei single-flights identical OAuth work while sending each notification exactly once', async () => {
  const auth = deferred<PushTransportResponse>(); const calls: PushTransportRequest[] = [];
  const adapter = new HuaweiAdapter({ execute: async request => { calls.push(request); return request.kind === 'huawei_auth' ? auth.promise : acceptedResponse(); } }, () => INITIAL_TIME);
  const pending = Array.from({ length: 16 }, () => adapter.send(input()));
  assert.equal(calls.length, 1); assert.equal(calls[0].kind, 'huawei_auth');
  auth.resolve(authResponse()); const outcomes = await Promise.all(pending);
  assert.ok(outcomes.every(value => value.state === 'provider_accepted')); assert.equal(calls.filter(value => value.kind === 'huawei_send').length, 16);
});

test('Huawei clears failed single-flight work and does not cache failed authentication', async () => {
  const auth = deferred<PushTransportResponse>(); let authCalls = 0; let sendCalls = 0;
  const adapter = new HuaweiAdapter({ execute: async request => {
    if (request.kind === 'huawei_auth') return ++authCalls === 1 ? auth.promise : authResponse();
    sendCalls++; return acceptedResponse();
  } }, () => INITIAL_TIME);
  const first = adapter.send(input()), second = adapter.send(input()); auth.reject(new Error('synthetic-secret-raw-network-error'));
  assert.deepEqual(await Promise.all([first, second]), [result('not_sent', 'HUAWEI_AUTH_UNAVAILABLE'), result('not_sent', 'HUAWEI_AUTH_UNAVAILABLE')]);
  assert.equal(authCalls, 1); assert.equal(sendCalls, 0);
  assert.equal((await adapter.send(input())).state, 'provider_accepted'); assert.equal(authCalls, 2); assert.equal(sendCalls, 1);
});

test('Huawei bounds concurrent OAuth work to 128 entries without evicting active work', async () => {
  const auth = deferred<PushTransportResponse>(); let authCalls = 0; let sendCalls = 0;
  const adapter = new HuaweiAdapter({ execute: async request => {
    if (request.kind === 'huawei_auth') { authCalls++; return auth.promise; } sendCalls++; return acceptedResponse();
  } }, () => INITIAL_TIME);
  const pending = Array.from({ length: 128 }, (_, index) => { const value = input(); value.organizerId = index + 1; return adapter.send(value); });
  const excess = input(); excess.organizerId = 129;
  assert.deepEqual(await adapter.send(excess), result('not_sent', 'HUAWEI_AUTH_CAPACITY')); assert.equal(authCalls, 128); assert.equal(sendCalls, 0);
  const duplicate = input(); duplicate.organizerId = 1; const shared = adapter.send(duplicate); assert.equal(authCalls, 128);
  auth.resolve(authResponse()); assert.ok((await Promise.all([...pending, shared])).every(value => value.state === 'provider_accepted'));
  assert.equal(sendCalls, 129); assert.equal((await adapter.send(excess)).state, 'provider_accepted'); assert.equal(authCalls, 129);
});

test('Huawei completed bearer cache is bounded to 128 entries with least-recently-used eviction', async () => {
  const f = fixture();
  for (let organizerId = 1; organizerId <= 128; organizerId++) { const value = input(); value.organizerId = organizerId; await f.adapter.send(value); }
  assert.equal(f.authCalls().length, 128);
  const value = input(); value.organizerId = 1; await f.adapter.send(value);
  value.organizerId = 129; await f.adapter.send(value); assert.equal(f.authCalls().length, 129);
  value.organizerId = 1; await f.adapter.send(value); assert.equal(f.authCalls().length, 129);
  value.organizerId = 2; await f.adapter.send(value); assert.equal(f.authCalls().length, 130);
});

test('Huawei rejects malformed OAuth tokens and expiry values without a send or raw response leak', async () => {
  const bodies: unknown[] = [null, [], {}, { access_token: BEARER }, { expires_in: 3600 },
    ...['', 'bearer\r\nx-header: injected', 'token with spaces', 'a'.repeat(8193), 123, null].map(access_token => ({ access_token, expires_in: 3600 })),
    ...[0, 60, -1, 86401, 1.5, null, true, {}, [], '', '3600.0', '1e3', ' 3600', 'NaN', Number.MAX_SAFE_INTEGER].map(expires_in => ({ access_token: BEARER, expires_in })),
  ];
  for (const body of bodies) {
    const f = fixture(acceptedResponse(), { status: 200, body: JSON.stringify(body) });
    assert.deepEqual(await f.adapter.send(input()), result('not_sent', 'HUAWEI_AUTH_RESPONSE_INVALID')); assert.equal(f.calls.length, 1);
  }
  for (const auth of [{ status: 200, body: '{invalid-json' }, { status: 200, body: 'x'.repeat(16385) }, { status: 500, body: SECRET },
    { status: 401, body: BEARER }, { status: 302, body: SECRET }, { status: '200', body: authResponse().body }]) {
    const f = fixture(acceptedResponse(), auth as PushTransportResponse); const value = await f.adapter.send(input());
    assert.equal(value.state, 'not_sent'); assert.equal(value.retryAutomatically, false); assert.equal(f.calls.length, 1);
    assert.equal(JSON.stringify(value).includes(SECRET), false); assert.equal(JSON.stringify(value).includes(BEARER), false);
  }
});

test('Huawei authentication network failures are not-sent and never trigger message transmission', async () => {
  for (const error of [new PushTransportError('disabled'), new PushTransportError('invalid_request'), new PushTransportError('network'),
    new PushTransportError('oversized_response'), new Error(`raw-private-error:${SECRET}`)]) {
    const calls: PushTransportRequest[] = []; const adapter = new HuaweiAdapter({ execute: async request => { calls.push(request); throw error; } });
    assert.deepEqual(await adapter.send(input()), result('not_sent', error instanceof PushTransportError && error.kind === 'disabled' ? 'TRANSPORT_DISABLED' : 'HUAWEI_AUTH_UNAVAILABLE'));
    assert.equal(calls.length, 1); assert.equal(calls[0].kind, 'huawei_auth');
  }
});

test('Huawei post-authentication transport failures are unknown except definite pre-network guards', async () => {
  const failures: Array<[unknown, PushOutcome['state'], string]> = [
    [new PushTransportError('disabled'), 'not_sent', 'TRANSPORT_DISABLED'], [new PushTransportError('invalid_request'), 'not_sent', 'HUAWEI_REQUEST_INVALID'],
    [new PushTransportError('network'), 'delivery_unknown', 'HUAWEI_TRANSPORT_UNCERTAIN'],
    [new PushTransportError('oversized_response'), 'delivery_unknown', 'HUAWEI_TRANSPORT_UNCERTAIN'],
    [new Error(`raw-secret:${SECRET}`), 'delivery_unknown', 'HUAWEI_TRANSPORT_UNCERTAIN'],
    [{ kind: 'disabled', message: SECRET }, 'delivery_unknown', 'HUAWEI_TRANSPORT_UNCERTAIN'],
  ];
  for (const [error, state, code] of failures) {
    let calls = 0; const adapter = new HuaweiAdapter({ execute: async request => { calls++; if (request.kind === 'huawei_auth') return authResponse(); throw error; } });
    assert.deepEqual(await adapter.send(input()), result(state, code)); assert.equal(calls, 2);
  }
});

test('Huawei acceptance means provider-accepted only; documented rejection codes never deactivate devices', async () => {
  for (const code of ['80000000', 80000000]) {
    const f = fixture({ status: 200, body: JSON.stringify({ code }) }); assert.deepEqual(await f.adapter.send(input()), result('provider_accepted', 'HUAWEI_ACCEPTED'));
  }
  for (const [code, mapped] of [['80200001', 'HUAWEI_AUTH_REJECTED'], ['80200003', 'HUAWEI_AUTH_EXPIRED'],
    ['80300007', 'HUAWEI_TOKEN_OR_APP_REJECTED'], ['80300008', 'HUAWEI_PAYLOAD_REJECTED'], ['80300010', 'HUAWEI_TARGETS_REJECTED']]) {
    const f = fixture({ status: 200, body: JSON.stringify({ code, illegal_tokens: [input().deviceToken], msg: SECRET }) });
    assert.deepEqual(await f.adapter.send(input()), result('provider_rejected', mapped)); assert.equal(f.calls.length, 2);
  }
  for (const status of [400, 401, 403, 404, 410, 429]) {
    const f = fixture({ status, body: JSON.stringify({ code: '80000000', illegal_tokens: [input().deviceToken], msg: SECRET }) });
    assert.deepEqual(await f.adapter.send(input()), result('provider_rejected', 'HUAWEI_HTTP_REJECTED'));
  }
});

test('Huawei partial acceptance, unknown codes and malformed results remain delivery-unknown without retries', async () => {
  const bodies = ['{invalid-json', '', 'null', '[]', '{}', '"80000000"',
    ...['80100000', '99999999', 'constructor', '__proto__', 'toString', null, true, ['80000000'], { code: '80000000' }].map(code => JSON.stringify({ code }))];
  for (const body of bodies) {
    const f = fixture({ status: 200, body }); assert.deepEqual(await f.adapter.send(input()), result('delivery_unknown', 'HUAWEI_RESPONSE_UNCERTAIN'), body);
    assert.equal(f.calls.length, 2);
  }
  for (const status of [201, 204, 301, 500, 502, 503, 599, 600, -1, 400.5, '400', NaN]) {
    const f = fixture({ status: status as number, body: acceptedResponse().body });
    assert.deepEqual(await f.adapter.send(input()), result('delivery_unknown', 'HUAWEI_RESPONSE_UNCERTAIN'), String(status)); assert.equal(f.calls.length, 2);
  }
  for (const body of [null, {}, ['80000000'], 'x'.repeat(16385)]) {
    const f = fixture({ status: 200, body: body as string }); assert.deepEqual(await f.adapter.send(input()), result('delivery_unknown', 'HUAWEI_RESPONSE_UNCERTAIN'));
  }
});

test('Huawei results never echo credentials, bearer tokens, device tokens, notification text or provider messages', async () => {
  const value = input(); const provider = { code: 'untrusted-provider-response', msg: SECRET, access_token: BEARER, illegal_tokens: [value.deviceToken], content: value.content };
  const f = fixture({ status: 200, body: JSON.stringify(provider) }); const outcome = await f.adapter.send(value); const serialized = JSON.stringify(outcome);
  assert.deepEqual(outcome, result('delivery_unknown', 'HUAWEI_RESPONSE_UNCERTAIN'));
  for (const secret of [SECRET, BEARER, value.deviceToken, value.content.title, value.content.body, provider.code]) assert.equal(serialized.includes(secret), false);
  assert.deepEqual(Object.keys(outcome).sort(), ['code', 'invalidToken', 'retryAutomatically', 'state']);
});
