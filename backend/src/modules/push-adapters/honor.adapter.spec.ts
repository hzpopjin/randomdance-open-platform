import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HonorAdapter } from './honor.adapter';
import { LivePushTransport } from './live-push.transport';
import { AndroidAdapterInput, PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse } from './push-adapter.types';

// Synthetic credentials and in-memory transports only. Never authenticate or push.
const NOW = 1790924400000;
const input = (): AndroidAdapterInput<'honor'> => ({ organizerId: 7, configRevision: 2, attemptId: '10000000-0000-4000-8000-000000000001',
  provider: 'honor', deviceToken: 'honor.synthetic-token', content: { title: '活动提醒', body: '您报名的活动即将开始' },
  credentials: { appId: '10001', appKey: 'different-client-id', appSecret: 'synthetic-secret', packageName: 'cn.example.app' } });
const response = (body: unknown, status = 200): PushTransportResponse => ({ status, body: JSON.stringify(body) });
const AUTH = response({ access_token: 'synthetic-bearer', expires_in: 3600, token_type: 'Bearer' });
const ACCEPTED = response({ code: 200, data: { sendResult: true, failTokens: [], expireTokens: [], requestId: 'private-id' } });
function fixture(send = ACCEPTED, auth = AUTH) {
  const calls: PushTransportRequest[] = []; let now = NOW;
  const transport: PushTransport = { execute: async request => { calls.push(request); return request.kind === 'honor_auth' ? auth : send; } };
  return { calls, adapter: new HonorAdapter(transport, () => now), setNow: (value: number) => { now = value; } };
}

test('HONOR uses Push Client ID separately from App ID and explicit service-only single-device payload', async () => {
  const f = fixture(), value = input();
  Object.assign(value, { navigation: { url: 'https://ignored.example' }, endpoint: 'https://ignored.example', headers: { timestamp: '0' } });
  Object.assign(value.content, { image: 'https://ignored.example', importance: 'LOW' });
  const snapshot = structuredClone(value);
  assert.deepEqual(await f.adapter.send(value), { state: 'provider_accepted', code: 'HONOR_ACCEPTED', retryAutomatically: false, invalidToken: false });
  assert.deepEqual(f.calls[0], { kind: 'honor_auth', clientId: value.credentials.appKey, clientSecret: value.credentials.appSecret });
  assert.deepEqual(f.calls[1], { kind: 'honor_send', appId: value.credentials.appId, accessToken: 'synthetic-bearer', timestamp: String(NOW),
    body: JSON.stringify({ android: { notification: { title: value.content.title, body: value.content.body, clickAction: { type: 3 }, importance: 'NORMAL' } }, token: [value.deviceToken] }) });
  assert.deepEqual(value, snapshot);
});

test('HONOR refreshes 60 seconds before expiry and isolates owner, revision and credential changes', async () => {
  const f = fixture(); await f.adapter.send(input()); f.setNow(NOW + 3540000 - 1); await f.adapter.send(input());
  assert.equal(f.calls.filter(call => call.kind === 'honor_auth').length, 1);
  f.setNow(NOW + 3540000); await f.adapter.send(input());
  assert.equal(f.calls.filter(call => call.kind === 'honor_auth').length, 2);
  const mutations: Array<(v: AndroidAdapterInput<'honor'>) => void> = [v => v.organizerId++, v => v.configRevision++,
    v => { v.credentials.appId += '2'; }, v => { v.credentials.packageName += '.new'; }, v => { v.credentials.appKey += '-rotated'; }, v => { v.credentials.appSecret += '-rotated'; }];
  for (const mutate of mutations) { const value = input(); mutate(value); await f.adapter.send(value); }
  assert.equal(f.calls.filter(call => call.kind === 'honor_auth').length, 2 + mutations.length);
});

test('HONOR coalesces auth only, sends each caller once, and bounds completed and pending caches', async () => {
  let release: (value: PushTransportResponse) => void; const pending = new Promise<PushTransportResponse>(resolve => { release = resolve; });
  let authCalls = 0, sendCalls = 0;
  const adapter = new HonorAdapter({ execute: async req => { if (req.kind === 'honor_auth') { authCalls++; return pending; } sendCalls++; return ACCEPTED; } }, () => NOW);
  const a = adapter.send(input()), b = adapter.send(input());
  await Promise.resolve(); assert.equal(authCalls, 1); release!(AUTH); await Promise.all([a, b]); assert.equal(sendCalls, 2);
  const f = fixture(); for (let owner = 1; owner <= 129; owner++) { const value = input(); value.organizerId = owner; await f.adapter.send(value); }
  const first = input(); first.organizerId = 1; await f.adapter.send(first);
  assert.equal(f.calls.filter(call => call.kind === 'honor_auth').length, 130);
  let unblock: (value: PushTransportResponse) => void; const held = new Promise<PushTransportResponse>(resolve => { unblock = resolve; });
  const capped = new HonorAdapter({ execute: async req => req.kind === 'honor_auth' ? held : ACCEPTED }, () => NOW);
  const jobs = Array.from({ length: 128 }, (_, n) => { const value = input(); value.organizerId = n + 1; return capped.send(value); });
  const extra = input(); extra.organizerId = 129;
  assert.equal((await capped.send(extra)).code, 'AUTH_CAPACITY'); unblock!(AUTH); await Promise.all(jobs);
});

test('HONOR rejects runtime malformed inputs, keys, Unicode and UTF-8 oversize before transport', async () => {
  const mutations: Array<(v: any) => void> = [v => { v.provider = 'vivo'; }, v => { v.deviceToken = ['two']; }, v => { v.deviceToken = 'token\nvalue'; },
    v => { v.organizerId = 0; }, v => { v.configRevision = '2'; }, v => { v.attemptId = 'invalid'; }, v => { v.content = null; },
    v => { v.content.title = '\ud800'; }, v => { v.credentials = null; }, v => { delete v.credentials.appKey; }, v => { v.credentials.appSecret = '\nsecret'; },
    v => { v.credentials.packageName = 'https://evil'; }, v => { v.credentials.category = 'LOW'; }, v => { v.credentials.channelId = 'unsupported'; },
    v => { v.content.body = '舞'.repeat(1400); }];
  for (const mutate of mutations) { const f = fixture(), value = input(); mutate(value); assert.equal((await f.adapter.send(value)).state, 'not_sent'); assert.equal(f.calls.length, 0); }
  for (const now of [NaN, Infinity, -1, 0, 1.2, 999999999999, 10000000000000, Number.MAX_SAFE_INTEGER + 1]) { const f = fixture(); f.setNow(now); assert.equal((await f.adapter.send(input())).state, 'not_sent'); assert.equal(f.calls.length, 0); }
  const f = fixture(); assert.equal((await f.adapter.send(null as any)).state, 'not_sent'); assert.equal(f.calls.length, 0);
});

test('HONOR honors full JSON UTF-8 payload boundary, including escaping and token bytes', async () => {
  const value = input(); value.content.title = 'T'; value.content.body = 'a';
  const base = Buffer.byteLength(JSON.stringify({ android: { notification: { title: 'T', body: '', clickAction: { type: 3 }, importance: 'NORMAL' } }, token: [value.deviceToken] }));
  const remaining = 4096 - base;
  value.content.body = '舞'.repeat(Math.floor(remaining / 3)) + 'a'.repeat(remaining % 3);
  const f = fixture(); assert.equal((await f.adapter.send(value)).state, 'provider_accepted');
  value.content.body += 'a'; const g = fixture(); assert.equal((await g.adapter.send(value)).code, 'HONOR_PAYLOAD_TOO_LARGE'); assert.equal(g.calls.length, 0);
});

test('HONOR failed/expired target lists never produce acceptance or automatic token deactivation', async () => {
  for (const field of ['failTokens', 'expireTokens']) {
    const f = fixture(response({ code: 200, data: { sendResult: true, [field]: [input().deviceToken] } }));
    const result = await f.adapter.send(input()); assert.equal(result.state, 'provider_rejected'); assert.equal(result.invalidToken, false); assert.equal(result.retryAutomatically, false);
  }
  for (const data of [{ sendResult: true, failTokens: ['foreign-token'] }, { sendResult: true, failTokens: null },
    { sendResult: true, expireTokens: 'bad' }, { sendResult: 'true' }, {}, { sendResult: true, failTokens: [input().deviceToken, input().deviceToken] }]) {
    assert.equal((await fixture(response({ code: 200, data })).adapter.send(input())).state, 'delivery_unknown');
  }
  assert.equal((await fixture(response({ code: 200, data: { sendResult: false } })).adapter.send(input())).state, 'provider_rejected');
  assert.equal((await fixture(response({ code: 80100000, data: { sendResult: true } })).adapter.send(input())).state, 'delivery_unknown');
});

test('HONOR allows only fixed rejection codes; malformed, partial, redirects and 5xx are unknown', async () => {
  for (const send of [response({ code: 999999, message: 'synthetic-secret' }), response({ code: '200', data: { sendResult: true } }),
    { status: 200, body: '{broken' }, { status: 200, body: 'x'.repeat(16385) }, response({ code: 200, data: { sendResult: true } }, 500),
    response({ code: 200, data: { sendResult: true } }, 302), response({ code: 500 })]) {
    const f = fixture(send), result = await f.adapter.send(input()); assert.equal(result.state, 'delivery_unknown'); assert.equal(f.calls.length, 2);
    assert.ok(!JSON.stringify(result).includes('synthetic-secret'));
  }
  for (const code of [400, 403, 404, 80100003, 80300007, 80300008, 80200021, 10207, 10205]) {
    const result = await fixture(response({ code, message: 'synthetic-secret', requestId: 'private-id' })).adapter.send(input());
    assert.equal(result.state, 'provider_rejected'); assert.equal(result.invalidToken, false); assert.ok(!JSON.stringify(result).includes('private-id'));
  }
  assert.equal((await fixture(response({}, 429)).adapter.send(input())).state, 'provider_rejected');
});

test('HONOR auth rejects missing expiry/token type, malformed bearer and oversized response before send', async () => {
  for (const auth of [response({ access_token: 'x', expires_in: 3600 }), response({ access_token: 'x', expires_in: '3600', token_type: 'Bearer' }),
    response({ access_token: 'x\r\nheader', expires_in: 3600, token_type: 'Bearer' }), response({ access_token: 'x', expires_in: 60, token_type: 'Bearer' }),
    response({ access_token: 'x', expires_in: 86401, token_type: 'Bearer' }), { status: 200, body: ' '.repeat(16385) }, response({}, 503), { status: 200, body: 'null' }]) {
    const f = fixture(ACCEPTED, auth); assert.equal((await f.adapter.send(input())).state, 'not_sent'); assert.equal(f.calls.length, 1);
  }
});

test('HONOR disabled/invalid request remains not sent; only post-auth transport failures are uncertain', async () => {
  for (const stage of ['auth', 'send']) for (const kind of ['disabled', 'invalid_request', 'network', 'oversized_response'] as const) {
    let calls = 0;
    const adapter = new HonorAdapter({ execute: async req => { calls++; if (stage === 'auth' || req.kind === 'honor_send') throw new PushTransportError(kind); return AUTH; } }, () => NOW);
    const result = await adapter.send(input()); assert.equal(result.state, stage === 'auth' || kind === 'disabled' || kind === 'invalid_request' ? 'not_sent' : 'delivery_unknown');
    assert.equal(result.retryAutomatically, false); assert.equal(calls, stage === 'auth' ? 1 : 2);
  }
});

test('HONOR full protocol wiring passes strict real-transport validation using fake fetch only', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => { calls.push({ url, init });
    return new Response(calls.length === 1 ? AUTH.body : ACCEPTED.body, { status: 200 }); }) as typeof fetch;
  const disabled = new HonorAdapter(new LivePushTransport({ fetchImpl: fakeFetch }), () => NOW);
  assert.equal((await disabled.send(input())).code, 'TRANSPORT_DISABLED'); assert.equal(calls.length, 0);
  const adapter = new HonorAdapter(new LivePushTransport({ enabled: true, fetchImpl: fakeFetch }), () => NOW);
  assert.equal((await adapter.send(input())).state, 'provider_accepted'); assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://iam.developer.honor.com/auth/realms/developer/protocol/openid-connect/token');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].init.body as string)), { grant_type: 'client_credentials', client_id: 'different-client-id', client_secret: 'synthetic-secret' });
  assert.equal(calls[1].url, 'https://push-api.cloud.hihonor.com/api/v1/10001/sendMessage');
  assert.equal((calls[1].init.headers as Record<string, string>).authorization, 'Bearer synthetic-bearer');
  assert.equal((calls[1].init.headers as Record<string, string>).timestamp, String(NOW));
  assert.equal(calls[1].init.redirect, 'error');
});
