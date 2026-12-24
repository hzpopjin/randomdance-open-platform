import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { OppoAdapter } from './oppo.adapter';
import { AndroidAdapterInput, PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse } from './push-adapter.types';

const NOW = 1790928000000;
function input(): AndroidAdapterInput<'oppo'> {
  return { provider: 'oppo', organizerId: 7, configRevision: 1, attemptId: '11111111-1111-4111-8111-111111111111',
    deviceToken: 'CN_fakeDevice', content: { title: '订单提醒', body: '订单状态已更新' },
    credentials: { appId: 'oppo-app', appKey: 'fake-app-key', appSecret: 'fake-master-secret',
      packageName: 'org.example.dance.app', channelId: 'service', category: 'ORDER' } };
}
function response(body: unknown, status = 200): PushTransportResponse { return { status, body: JSON.stringify(body) }; }
const accepted = () => response({ code: 0, data: { messageId: 'fake-message-id' } });
const authenticated = (created = NOW) => response({ code: 0, data: { auth_token: 'fake-auth-token', create_time: String(created) } });
class FakeTransport implements PushTransport {
  readonly requests: PushTransportRequest[] = [];
  constructor(private readonly run: (request: PushTransportRequest) => Promise<PushTransportResponse> | PushTransportResponse = r => r.kind === 'oppo_auth' ? authenticated() : accepted()) {}
  async execute(request: PushTransportRequest): Promise<PushTransportResponse> { this.requests.push(request); return this.run(request); }
}

test('OPPO hashes MasterSecret auth and explicitly builds one standard service alert', async () => {
  const transport = new FakeTransport(), adapter = new OppoAdapter(transport, () => NOW), i = input();
  assert.deepEqual(await adapter.send(i), { state: 'provider_accepted', code: 'OPPO_ACCEPTED', retryAutomatically: false, invalidToken: false });
  assert.deepEqual(transport.requests[0], { kind: 'oppo_auth', appKey: i.credentials.appKey, timestamp: String(NOW),
    sign: createHash('sha256').update(i.credentials.appKey + String(NOW) + i.credentials.appSecret).digest('hex') });
  const send = transport.requests[1]; assert.equal(send.kind, 'oppo_send');
  if (send.kind !== 'oppo_send') throw Error('Unexpected request');
  assert.deepEqual(JSON.parse(send.message), { target_type: 2, target_value: i.deviceToken, verify_registration_id: true,
    notification: { app_message_id: i.attemptId, style: 1, title: i.content.title, content: i.content.body,
      click_action_type: 0, off_line: false, channel_id: 'service', category: 'ORDER', notify_level: 1 } });
  assert.equal(send.authToken, 'fake-auth-token');
});

test('OPPO input and service configuration validation performs no auth or send', async () => {
  const cases: Array<(i: any) => any> = [() => null, () => [], i => ({ ...i, provider: 'xiaomi' }),
    i => ({ ...i, organizerId: 0 }), i => ({ ...i, organizerId: '7' }), i => ({ ...i, configRevision: NaN }),
    i => ({ ...i, attemptId: 'not-a-uuid' }), i => ({ ...i, deviceToken: '' }),
    i => ({ ...i, deviceToken: 'one,two' }), i => ({ ...i, deviceToken: 'one;two' }),
    i => ({ ...i, deviceToken: 'x'.repeat(2049) }), i => ({ ...i, deviceToken: 'token\r\nheader' }),
    i => ({ ...i, navigation: { url: 'https://example.test' } }), i => ({ ...i, purpose: 'marketing' }),
    i => ({ ...i, content: { title: '', body: 'text' } }), i => ({ ...i, content: { title: ' ', body: 'text' } }),
    i => ({ ...i, content: { ...i.content, data: 'arbitrary' } }), i => ({ ...i, credentials: null }),
    i => ({ ...i, credentials: { ...i.credentials, appId: '' } }),
    i => ({ ...i, credentials: { ...i.credentials, appKey: '' } }),
    i => ({ ...i, credentials: { ...i.credentials, appSecret: 'secret\n' } }),
    i => ({ ...i, credentials: { ...i.credentials, packageName: 'one,two' } }),
    i => ({ ...i, credentials: { ...i.credentials, packageName: 'notapackage' } }),
    i => ({ ...i, credentials: { ...i.credentials, channelId: undefined } }),
    i => ({ ...i, credentials: { ...i.credentials, category: undefined } }),
    i => ({ ...i, credentials: { ...i.credentials, category: 'MARKETING' } }),
    i => ({ ...i, credentials: { ...i.credentials, category: 'SUBSCRIPTION' } }),
    i => ({ ...i, credentials: { ...i.credentials, endpoint: 'https://example.test' } })];
  for (const change of cases) {
    const transport = new FakeTransport();
    const result = await new OppoAdapter(transport, () => NOW).send(change(input()));
    assert.equal(result.state, 'not_sent'); assert.equal(result.retryAutomatically, false); assert.equal(transport.requests.length, 0);
  }
});

test('OPPO current Unicode50 boundaries, UTF-8 safety, and strict content shape', async () => {
  for (const text of ['中'.repeat(50), '🙂'.repeat(50)]) {
    const i = input(); i.content = { title: text, body: text };
    assert.equal((await new OppoAdapter(new FakeTransport(), () => NOW).send(i)).state, 'provider_accepted');
  }
  for (const text of ['中'.repeat(51), '🙂'.repeat(51), '\ud800', 'a\u0000b', 'a'.repeat(2001)]) {
    const transport = new FakeTransport(), i = input(); i.content.body = text;
    assert.equal((await new OppoAdapter(transport, () => NOW).send(i)).state, 'not_sent');
    assert.equal(transport.requests.length, 0);
  }
});

test('OPPO shares concurrent auth and separates owner, revision and credential material', async () => {
  let release: (response: PushTransportResponse) => void;
  const gate = new Promise<PushTransportResponse>(resolve => { release = resolve; });
  const transport = new FakeTransport(r => r.kind === 'oppo_auth' ? gate : accepted());
  const adapter = new OppoAdapter(transport, () => NOW);
  const calls = [adapter.send(input()), adapter.send(input()), adapter.send(input())];
  await Promise.resolve(); assert.equal(transport.requests.filter(r => r.kind === 'oppo_auth').length, 1);
  release(authenticated()); await Promise.all(calls);
  assert.equal(transport.requests.filter(r => r.kind === 'oppo_send').length, 3);
  await adapter.send(input()); assert.equal(transport.requests.filter(r => r.kind === 'oppo_auth').length, 1);
  const variants = [input(), input(), input(), input(), input()];
  variants[0].organizerId++; variants[1].configRevision++; variants[2].credentials.appSecret = 'rotated-secret';
  variants[3].credentials.appKey = 'rotated-key'; variants[4].credentials.packageName = 'cn.other.app';
  for (const i of variants) await adapter.send(i);
  assert.equal(transport.requests.filter(r => r.kind === 'oppo_auth').length, 6);
});

test('OPPO cache expires before local1h cap and never extends vendor24h create_time expiry', async () => {
  let time = NOW;
  const transport = new FakeTransport(r => r.kind === 'oppo_auth' ? authenticated(time) : accepted());
  const adapter = new OppoAdapter(transport, () => time);
  await adapter.send(input()); time = NOW + 3539999; await adapter.send(input());
  assert.equal(transport.requests.filter(r => r.kind === 'oppo_auth').length, 1);
  time++; await adapter.send(input()); assert.equal(transport.requests.filter(r => r.kind === 'oppo_auth').length, 2);
  time = NOW;
  const oldTransport = new FakeTransport(r => r.kind === 'oppo_auth' ? authenticated(NOW - 24 * 3600000 + 120000) : accepted());
  const oldAdapter = new OppoAdapter(oldTransport, () => time);
  await oldAdapter.send(input()); time += 59999; await oldAdapter.send(input());
  assert.equal(oldTransport.requests.filter(r => r.kind === 'oppo_auth').length, 1);
  time++; assert.equal((await oldAdapter.send(input())).state, 'not_sent');
  assert.equal(oldTransport.requests.filter(r => r.kind === 'oppo_auth').length, 2);
});

test('OPPO bounds auth cache and pending concurrency without a retry', async () => {
  let release: (response: PushTransportResponse) => void;
  const gate = new Promise<PushTransportResponse>(resolve => { release = resolve; });
  const transport = new FakeTransport(r => r.kind === 'oppo_auth' ? gate : accepted());
  const adapter = new OppoAdapter(transport, () => NOW);
  const pending = Array.from({ length: 128 }, (_, index) => { const i = input(); i.organizerId = index + 1; return adapter.send(i); });
  const overflow = input(); overflow.organizerId = 1000;
  assert.equal((await adapter.send(overflow)).code, 'AUTH_CAPACITY');
  release(authenticated()); await Promise.all(pending);
  const evicted = input(); evicted.organizerId = 1;
  await adapter.send(overflow); await adapter.send(evicted);
  // 128 distinct original keys + overflow + evicted organizer1.
  assert.equal(transport.requests.filter(r => r.kind === 'oppo_auth').length, 130);
});

test('OPPO snapshots credentials before awaiting auth and refreshes after clock rollback', async () => {
  let time = NOW;
  const t = new FakeTransport(r => r.kind === 'oppo_auth' ? authenticated(time) : accepted());
  const adapter = new OppoAdapter(t, () => time), i = input();
  const pending = adapter.send(i);
  i.credentials.appSecret = 'mutated-after-send'; i.credentials.appKey = 'mutated-key';
  await pending;
  const auth = t.requests[0]; assert.equal(auth.kind, 'oppo_auth');
  if (auth.kind !== 'oppo_auth') throw Error('Unexpected request');
  assert.equal(auth.appKey, 'fake-app-key');
  assert.equal(auth.sign, createHash('sha256').update('fake-app-key' + String(NOW) + 'fake-master-secret').digest('hex'));
  time--;
  await adapter.send(input());
  assert.equal(t.requests.filter(r => r.kind === 'oppo_auth').length, 2);
});

test('OPPO malformed, expired and failed auth never sends and does not cache failures', async () => {
  const invalid = [response({ code: 0 }), response({ code: '0', data: {} }), response({ code: 11, message: 'raw secret' }),
    response({ code: 0, data: { auth_token: 'bad\nheader', create_time: NOW } }),
    response({ code: 0, data: { auth_token: 'fake', create_time: NOW + 60001 } }),
    response({ code: 0, data: { auth_token: 'fake', create_time: NOW - 24 * 3600000 } }),
    response({ code: 0, data: { auth_token: 'fake', create_time: 'garbage' } }),
    response({ code: 0, data: { auth_token: 'fake' } }),
    { status: 200, body: 'x'.repeat(16385) }, { status: 503, body: '{}' }, { status: 200, body: '<html>' }];
  for (const reply of invalid) {
    const t = new FakeTransport(() => reply), adapter = new OppoAdapter(t, () => NOW);
    const first = await adapter.send(input()); assert.equal(first.state, 'not_sent');
    assert.equal(JSON.stringify(first).includes('raw secret'), false);
    await adapter.send(input()); assert.equal(t.requests.length, 2); assert.ok(t.requests.every(r => r.kind === 'oppo_auth'));
  }
  for (const time of [NaN, -1, Infinity, 1]) {
    const t = new FakeTransport(); assert.equal((await new OppoAdapter(t, () => time).send(input())).state, 'not_sent');
    assert.equal(t.requests.length, 0);
  }
});

test('OPPO explicit vendor rejection is distinct from partial/malformed/server uncertainty', async () => {
  for (const [reply, expected] of [
    [response({ code: 10000, message: 'CN_fakeDevice fake-master-secret' }), 'provider_rejected'],
    [response({ code: 11 }), 'provider_rejected'], [response({ code: 67 }), 'provider_rejected'],
    [response({ code: 41 }, 400), 'provider_rejected'], [response({ code: 0 }), 'delivery_unknown'],
    [response({ code: 0, data: { messageId: 'id', '10000': ['CN_fakeDevice'] } }), 'delivery_unknown'],
    [response({ code: 0, data: [{ messageId: 'id' }] }), 'delivery_unknown'],
    [response({ code: 0, data: { messageId: '' } }), 'delivery_unknown'],
    [response({ code: '0', data: { messageId: 'id' } }), 'delivery_unknown'],
    [response({ code: -1 }), 'delivery_unknown'], [response({ code: 32 }), 'delivery_unknown'],
    [response({ code: 99999 }), 'delivery_unknown'], [accepted(), 'provider_accepted'],
    [{ ...accepted(), status: 503 }, 'delivery_unknown'], [{ ...accepted(), status: 202 }, 'delivery_unknown'],
    [{ status: 400, body: '<html>' }, 'delivery_unknown'], [{ status: 200, body: 'x'.repeat(16385) }, 'delivery_unknown'],
  ] as const) {
    const t = new FakeTransport(r => r.kind === 'oppo_auth' ? authenticated() : reply);
    const result = await new OppoAdapter(t, () => NOW).send(input());
    assert.equal(result.state, expected); assert.equal(result.retryAutomatically, false); assert.equal(result.invalidToken, false);
    assert.equal(t.requests.length, 2);
    for (const raw of ['CN_fakeDevice', 'fake-master-secret', 'fake-message-id']) assert.equal(JSON.stringify(result).includes(raw), false);
  }
});

test('OPPO auth errors are pre-send; all send losses remain unknown except disabled/invalid_request', async () => {
  for (const kind of ['network', 'oversized_response', 'disabled', 'invalid_request'] as const) {
    const authTransport = new FakeTransport(() => { throw new PushTransportError(kind); });
    assert.equal((await new OppoAdapter(authTransport, () => NOW).send(input())).state, 'not_sent');
    const sendTransport = new FakeTransport(r => { if (r.kind === 'oppo_auth') return authenticated(); throw new PushTransportError(kind); });
    const result = await new OppoAdapter(sendTransport, () => NOW).send(input());
    assert.equal(result.state, ['disabled', 'invalid_request'].includes(kind) ? 'not_sent' : 'delivery_unknown');
    assert.equal(sendTransport.requests.length, 2);
  }
  const t = new FakeTransport(r => { if (r.kind === 'oppo_auth') return authenticated(); throw Error('timeout fake-master-secret'); });
  const result = await new OppoAdapter(t, () => NOW).send(input());
  assert.equal(result.state, 'delivery_unknown'); assert.equal(JSON.stringify(result).includes('fake-master-secret'), false);
});
