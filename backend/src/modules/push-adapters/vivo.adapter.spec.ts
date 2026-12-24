import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VivoAdapter } from './vivo.adapter';
import { LivePushTransport } from './live-push.transport';
import { AndroidAdapterInput, PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse } from './push-adapter.types';

// All tokens/credentials are synthetic and all transport operations are in-memory.
const NOW = 1790924400000;
const input = (): AndroidAdapterInput<'vivo'> => ({ organizerId: 7, configRevision: 2, attemptId: '10000000-0000-4000-8000-000000000001',
  provider: 'vivo', deviceToken: 'v2-synthetic-token', content: { title: 'Preview title', body: 'Preview body' },
  credentials: { appId: '10004', appKey: 'synthetic-app-key', appSecret: 'synthetic-secret', packageName: 'cn.example.app', templateId: 't1-fixture-2t' },
  vivoTemplate: { templateId: 't1-fixture-2t', templateParams: { keywords1: '2026年10月2日', keywords2: '19:30' } } });
const response = (body: unknown, status = 200): PushTransportResponse => ({ status, body: JSON.stringify(body) });
const AUTH = response({ accessToken: 'synthetic.bearer', expiresIn: 86400, tokenType: 'Bearer ' });
const ACCEPTED = response({ message: { name: 'private-message-id' } });
function fixture(send = ACCEPTED, auth = AUTH) {
  let now = NOW; const calls: PushTransportRequest[] = [];
  const transport: PushTransport = { execute: async request => { calls.push(request); return request.kind === 'vivo_oauth' ? auth : send; } };
  return { calls, adapter: new VivoAdapter(transport, () => now), setNow: (value: number) => { now = value; } };
}

test('vivo uses current OAuth and explicit approved template parameters, never legacy MD5 or inferred title/body', async () => {
  const f = fixture(), value = input();
  assert.deepEqual(await f.adapter.send(value), { state: 'provider_accepted', code: 'VIVO_ACCEPTED', retryAutomatically: false, invalidToken: false });
  assert.deepEqual(f.calls[0], { kind: 'vivo_oauth', clientId: value.credentials.appKey, clientSecret: value.credentials.appSecret });
  assert.deepEqual(f.calls[1], { kind: 'vivo_template_send', appId: '10004', accessToken: 'synthetic.bearer', body: JSON.stringify({
    message: { templateNotification: { templateId: 't1-fixture-2t', templateParams: value.vivoTemplate!.templateParams, clickAction: { type: 0 } } },
    options: { ttl: 30, sendOnline: true, appMessageId: value.attemptId }, target: { token: [value.deviceToken] } }) });
  assert.ok(!JSON.stringify(f.calls[1]).includes(value.content.title)); assert.ok(!JSON.stringify(f.calls[1]).includes(value.content.body));
});

test('vivo reconstructs only allowed launch-app template fields and snapshots before auth await', async () => {
  const value = input(); Object.assign(value, { options: { ttl: 999 }, navigation: { url: 'https://ignored.example' }, target: { token: ['other-token'] } });
  Object.assign(value.vivoTemplate!, { clickAction: { type: 2, uri: 'https://ignored.example' } });
  let release: (r: PushTransportResponse) => void; const held = new Promise<PushTransportResponse>(resolve => { release = resolve; }); const calls: PushTransportRequest[] = [];
  const adapter = new VivoAdapter({ execute: async request => { calls.push(request); return request.kind === 'vivo_oauth' ? held : ACCEPTED; } }, () => NOW);
  const job = adapter.send(value); await Promise.resolve();
  value.credentials.appId = '20000'; value.credentials.appSecret = 'mutated-secret'; value.vivoTemplate!.templateParams.keywords1 = 'mutated-param'; value.deviceToken = 'mutated-token';
  release!(AUTH); assert.equal((await job).state, 'provider_accepted');
  const sent = calls[1] as Extract<PushTransportRequest, { kind: 'vivo_template_send' }>;
  assert.equal(sent.appId, '10004'); assert.equal(JSON.parse(sent.body).message.templateNotification.templateParams.keywords1, '2026年10月2日');
  assert.deepEqual(JSON.parse(sent.body).target.token, ['v2-synthetic-token']);
  assert.ok(!sent.body.includes('ignored.example')); assert.ok(!sent.body.includes('mutated'));
});

test('vivo missing/mismatched approved template blocks before auth and cannot use raw system/IM/marketing category', async () => {
  for (const mutate of [(v: any) => { delete v.vivoTemplate; }, (v: any) => { delete v.credentials.templateId; },
    (v: any) => { v.vivoTemplate.templateId = 't1-other-2t'; }, (v: any) => { v.credentials.templateId = 'https://invalid.example'; }]) {
    const f = fixture(), value = input(); mutate(value); assert.equal((await f.adapter.send(value)).state, 'not_sent'); assert.equal(f.calls.length, 0);
  }
  for (const category of ['0', '1', 'IM', 'TODO', 'ACCOUNT', 'ORDER', 'SUBSCRIPTION', 'MARKETING']) {
    const f = fixture(), value = input(); value.credentials.category = category;
    assert.equal((await f.adapter.send(value)).code, 'VIVO_CONFIG_INVALID'); assert.equal(f.calls.length, 0);
  }
});

test('vivo rejects noncanonical/unsafe numeric app IDs, wrong provider, invalid tokens and credentials at runtime', async () => {
  for (const appId of ['0', '-1', '1.0', '1e3', '+1', '01', ' 1', '1 ', '9007199254740992', '1/../../x', '１']) {
    const f = fixture(), value = input(); value.credentials.appId = appId; assert.equal((await f.adapter.send(value)).state, 'not_sent'); assert.equal(f.calls.length, 0);
  }
  const mutations: Array<(v: any) => void> = [v => { v.provider = 'honor'; }, v => { v.deviceToken = ['one', 'two']; }, v => { v.deviceToken = 'bad\r\n'; },
    v => { v.credentials.appId = 10004; }, v => { v.credentials.appKey = null; }, v => { v.credentials.appSecret = 'bad\n'; },
    v => { v.credentials.packageName = ''; }, v => { v.credentials.channelId = 'unsupported'; }, v => { v.organizerId = 0; },
    v => { v.configRevision = 1.5; }, v => { v.attemptId = 'random'; }, v => { v.content.title = ''; }, v => { v.credentials = null; }];
  for (const mutate of mutations) { const f = fixture(), value = input(); mutate(value); assert.equal((await f.adapter.send(value)).state, 'not_sent'); assert.equal(f.calls.length, 0); }
  const f = fixture(); assert.equal((await f.adapter.send(null as any)).state, 'not_sent'); assert.equal(f.calls.length, 0);
});

test('vivo validates template parameter types, key allowlist, UTF-8 local bounds and full 4096-byte body', async () => {
  const cases: unknown[] = [null, [], 'map', { keywords0: 'x' }, { keywords1000: 'x' }, { anyOption: 'x' }, { keywords1: 3 },
    { keywords1: '\ud800' }, { keywords1: '' }, { keywords1: '舞'.repeat(342) }, Object.fromEntries(Array.from({ length: 33 }, (_, n) => [`keywords${n + 1}`, 'x']))];
  for (const params of cases) { const f = fixture(), value = input(); value.vivoTemplate!.templateParams = params as any;
    assert.equal((await f.adapter.send(value)).code, 'VIVO_TEMPLATE_INVALID'); assert.equal(f.calls.length, 0); }
  const staticValue = input(); staticValue.vivoTemplate!.templateParams = {};
  assert.equal((await fixture().adapter.send(staticValue)).state, 'provider_accepted');
  const big = input(); big.vivoTemplate!.templateParams = { keywords1: 'x'.repeat(1024), keywords2: 'x'.repeat(1024), keywords3: 'x'.repeat(1024), keywords4: 'x'.repeat(1024) };
  const f = fixture(); assert.equal((await f.adapter.send(big)).code, 'VIVO_PAYLOAD_TOO_LARGE'); assert.equal(f.calls.length, 0);
  const exact = input(); exact.vivoTemplate!.templateParams = { keywords1: 'x'.repeat(1024), keywords2: 'x'.repeat(1024), keywords3: 'x'.repeat(1024), keywords4: 'x' };
  const warm = fixture(); await warm.adapter.send(exact);
  const request = warm.calls[1] as Extract<PushTransportRequest, { kind: 'vivo_template_send' }>;
  const padding = 4096 - Buffer.byteLength(request.body); exact.vivoTemplate!.templateParams.keywords4 += 'x'.repeat(padding);
  const boundary = fixture(); assert.equal((await boundary.adapter.send(exact)).state, 'provider_accepted');
  assert.equal(Buffer.byteLength((boundary.calls[1] as any).body), 4096);
  exact.vivoTemplate!.templateParams.keywords4 += 'x'; const over = fixture(); assert.equal((await over.adapter.send(exact)).code, 'VIVO_PAYLOAD_TOO_LARGE'); assert.equal(over.calls.length, 0);
});

test('vivo auth uses a bounded, owner/revision/material/template-isolated cache with skew', async () => {
  const f = fixture(); await f.adapter.send(input()); f.setNow(NOW + 3540000 - 1); await f.adapter.send(input());
  assert.equal(f.calls.filter(r => r.kind === 'vivo_oauth').length, 1);
  f.setNow(NOW + 3540000); await f.adapter.send(input()); assert.equal(f.calls.filter(r => r.kind === 'vivo_oauth').length, 2);
  const changes: Array<(v: AndroidAdapterInput<'vivo'>) => void> = [v => v.organizerId++, v => v.configRevision++, v => { v.credentials.appId = '10005'; },
    v => { v.credentials.appKey += '-2'; }, v => { v.credentials.appSecret += '-2'; }, v => { v.credentials.packageName += '.second'; },
    v => { v.credentials.templateId = 't1-other'; v.vivoTemplate!.templateId = 't1-other'; }];
  for (const change of changes) { const value = input(); change(value); await f.adapter.send(value); }
  assert.equal(f.calls.filter(r => r.kind === 'vivo_oauth').length, 2 + changes.length);
  const g = fixture(); for (let owner = 1; owner <= 129; owner++) { const value = input(); value.organizerId = owner; await g.adapter.send(value); }
  const first = input(); first.organizerId = 1; await g.adapter.send(first); assert.equal(g.calls.filter(r => r.kind === 'vivo_oauth').length, 130);
});

test('vivo pending auth deduplicates but never retries or combines sends', async () => {
  let release: (r: PushTransportResponse) => void; const held = new Promise<PushTransportResponse>(resolve => { release = resolve; });
  const calls: PushTransportRequest[] = []; const adapter = new VivoAdapter({ execute: async req => { calls.push(req); return req.kind === 'vivo_oauth' ? held : ACCEPTED; } }, () => NOW);
  const jobs = [adapter.send(input()), adapter.send(input())]; await Promise.resolve(); assert.equal(calls.length, 1); release!(AUTH); await Promise.all(jobs);
  assert.equal(calls.filter(r => r.kind === 'vivo_oauth').length, 1); assert.equal(calls.filter(r => r.kind === 'vivo_template_send').length, 2);
});

test('vivo requires current response shape; legacy successes, token lists and contradictory partial data are unknown', async () => {
  for (const body of [{}, { result: 0, taskId: 'old-api' }, { message: {} }, { message: { name: 123 } }, { message: { name: '' } },
    { message: { name: 'private-id' }, invalidUsers: [{ userid: input().deviceToken, status: 1 }] },
    { message: { name: 'private-id', failTokens: [] } }, { message: { name: 'private-id' }, error: 'synthetic-secret' },
    { message: { name: 'private-id' }, result: 10302 }, { message: ['private-id'] }]) {
    const f = fixture(response(body)), result = await f.adapter.send(input()); assert.equal(result.state, 'delivery_unknown');
    assert.equal(result.invalidToken, false); assert.equal(result.retryAutomatically, false); assert.equal(f.calls.length, 2);
    assert.ok(!JSON.stringify(result).includes('private-id')); assert.ok(!JSON.stringify(result).includes('synthetic-secret'));
  }
});

test('vivo fixed HTTP rejection codes are sanitized; 409, 5xx, redirects, malformed and oversized responses stay unknown', async () => {
  for (const status of [400, 401, 404, 405, 413, 415, 422, 429]) {
    const result = await fixture(response({ message: 'synthetic-secret', token: input().deviceToken }, status)).adapter.send(input());
    assert.equal(result.state, 'provider_rejected'); assert.equal(result.invalidToken, false); assert.equal(result.retryAutomatically, false);
    assert.ok(!JSON.stringify(result).includes(input().deviceToken)); assert.ok(!JSON.stringify(result).includes('synthetic-secret'));
  }
  for (const send of [response({ message: { name: 'private-id' } }, 409), response({}, 500), response({}, 503), response({}, 302), response({}, 418),
    { status: 200, body: 'x'.repeat(16385) }, { status: 200, body: 'malformed' }]) {
    const f = fixture(send); assert.equal((await f.adapter.send(input())).state, 'delivery_unknown'); assert.equal(f.calls.length, 2);
  }
});

test('vivo OAuth accepts documented Bearer trailing space, strictly validates expiry and never leaks provider errors', async () => {
  for (const tokenType of ['Bearer', 'Bearer ']) assert.equal((await fixture(ACCEPTED, response({ accessToken: 'valid-token', expiresIn: 3600, tokenType })).adapter.send(input())).state, 'provider_accepted');
  for (const auth of [response({ result: 0, authToken: 'legacy-token' }), response({ accessToken: 'valid-token', expiresIn: '3600', tokenType: 'Bearer' }),
    response({ accessToken: 'valid-token', expiresIn: 60, tokenType: 'Bearer' }), response({ accessToken: 'valid-token', expiresIn: 86401, tokenType: 'Bearer' }),
    response({ accessToken: 'bad\r\n', expiresIn: 3600, tokenType: 'Bearer' }), response({ accessToken: 'valid-token', expiresIn: 3600, tokenType: 'Bearer\r\n' }),
    { status: 200, body: 'x'.repeat(16385) }, response({ error: 'synthetic-secret' }, 503), { status: 200, body: '[]' }]) {
    const f = fixture(ACCEPTED, auth), result = await f.adapter.send(input()); assert.equal(result.state, 'not_sent'); assert.equal(f.calls.length, 1);
    assert.ok(!JSON.stringify(result).includes('synthetic-secret'));
  }
});

test('vivo disabled/invalid request is not sent; send timeout is unknown with no retries/deactivation', async () => {
  for (const stage of ['auth', 'send']) for (const kind of ['disabled', 'invalid_request', 'network', 'oversized_response'] as const) {
    let calls = 0; const adapter = new VivoAdapter({ execute: async req => { calls++; if (stage === 'auth' || req.kind === 'vivo_template_send') throw new PushTransportError(kind); return AUTH; } }, () => NOW);
    const result = await adapter.send(input()); assert.equal(result.state, stage === 'auth' || kind === 'disabled' || kind === 'invalid_request' ? 'not_sent' : 'delivery_unknown');
    assert.equal(result.retryAutomatically, false); assert.equal(result.invalidToken, false); assert.equal(calls, stage === 'auth' ? 1 : 2);
  }
  for (const now of [NaN, Infinity, -1, 1.5]) { const f = fixture(); f.setNow(now); assert.equal((await f.adapter.send(input())).code, 'VIVO_CLOCK_INVALID'); assert.equal(f.calls.length, 0); }
});

test('vivo full current OAuth/template wiring passes real-transport validation through in-memory fake fetch only', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => { calls.push({ url, init });
    return new Response(calls.length === 1 ? AUTH.body : ACCEPTED.body, { status: 200 }); }) as typeof fetch;
  const disabled = new VivoAdapter(new LivePushTransport({ fetchImpl: fakeFetch }), () => NOW);
  assert.equal((await disabled.send(input())).code, 'TRANSPORT_DISABLED'); assert.equal(calls.length, 0);
  const adapter = new VivoAdapter(new LivePushTransport({ enabled: true, fetchImpl: fakeFetch }), () => NOW);
  assert.equal((await adapter.send(input())).state, 'provider_accepted'); assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api-push.vivo.com.cn/v1/oauth2/token');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].init.body as string)), { grantType: 'client_credentials', clientId: 'synthetic-app-key', clientSecret: 'synthetic-secret' });
  assert.equal(calls[1].url, 'https://api-push.vivo.com.cn/v1/projects/10004/messages:send');
  assert.deepEqual(calls[1].init.headers, { 'content-type': 'application/json', authorization: 'Bearer synthetic.bearer', 'message-type': '4' });
  assert.equal(calls[1].init.redirect, 'error');
});
