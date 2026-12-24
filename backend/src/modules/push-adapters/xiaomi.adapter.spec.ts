import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { XiaomiAdapter } from './xiaomi.adapter';
import { AndroidAdapterInput, PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse } from './push-adapter.types';

function input(): AndroidAdapterInput<'xiaomi'> {
  return { provider: 'xiaomi', organizerId: 7, configRevision: 1, attemptId: '11111111-1111-4111-8111-111111111111',
    deviceToken: 'fake_xiaomi_regid', content: { title: '订单提醒', body: '订单状态已更新' },
    credentials: { appId: '123456', appSecret: 'fake-app-secret', packageName: 'org.example.dance.app', channelId: 'service' } };
}
function response(body: unknown, status = 200): PushTransportResponse { return { status, body: JSON.stringify(body) }; }
const accepted = () => response({ result: 'ok', code: 0, data: { id: 'fake-message-id' } });
class FakeTransport implements PushTransport {
  readonly requests: PushTransportRequest[] = [];
  constructor(private readonly run: (request: PushTransportRequest) => Promise<PushTransportResponse> | PushTransportResponse = () => accepted()) {}
  async execute(request: PushTransportRequest): Promise<PushTransportResponse> { this.requests.push(request); return this.run(request); }
}

test('Xiaomi creates exact single-device notification form with online-only retention and service channel', async () => {
  const t = new FakeTransport(), i = input();
  assert.deepEqual(await new XiaomiAdapter(t).send(i), { state: 'provider_accepted', code: 'XIAOMI_ACCEPTED', retryAutomatically: false, invalidToken: false });
  assert.deepEqual(t.requests, [{ kind: 'xiaomi_send', appSecret: 'fake-app-secret', fields: {
    registration_id: 'fake_xiaomi_regid', restricted_package_name: 'org.example.dance.app', title: '订单提醒', description: '订单状态已更新',
    payload: '{}', 'extra.channel_id': 'service', 'extra.notify_effect': '1', 'extra.only_send_once': '1',
  } }]);
});

test('Xiaomi validates provider, base, one target, credentials, service channel and rejects extra fields locally', async () => {
  const cases: Array<(i: any) => any> = [() => null, () => [], i => ({ ...i, provider: 'oppo' }),
    i => ({ ...i, organizerId: 0 }), i => ({ ...i, configRevision: 0 }), i => ({ ...i, configRevision: '1' }),
    i => ({ ...i, attemptId: 'bad' }), i => ({ ...i, deviceToken: '' }), i => ({ ...i, deviceToken: 'one,two' }),
    i => ({ ...i, deviceToken: 'one;two' }), i => ({ ...i, deviceToken: 'one two' }),
    i => ({ ...i, deviceToken: 'x'.repeat(2049) }), i => ({ ...i, deviceToken: ['one'] }),
    i => ({ ...i, content: { title: ' ', body: 'text' } }), i => ({ ...i, content: { title: 't', body: '' } }),
    i => ({ ...i, content: { ...i.content, url: 'https://example.test' } }), i => ({ ...i, purpose: 'marketing' }),
    i => ({ ...i, options: { 'extra.callback': 'https://example.test' } }), i => ({ ...i, credentials: null }),
    i => ({ ...i, credentials: { ...i.credentials, appId: '' } }), i => ({ ...i, credentials: { ...i.credentials, appSecret: '' } }),
    i => ({ ...i, credentials: { ...i.credentials, appSecret: 'bad\r\nheader' } }),
    i => ({ ...i, credentials: { ...i.credentials, appSecret: 'x'.repeat(4097) } }),
    i => ({ ...i, credentials: { ...i.credentials, packageName: 'one,two' } }),
    i => ({ ...i, credentials: { ...i.credentials, packageName: 'notapackage' } }),
    i => ({ ...i, credentials: { ...i.credentials, channelId: undefined } }),
    i => ({ ...i, credentials: { ...i.credentials, channelId: '' } }),
    i => ({ ...i, credentials: { ...i.credentials, channelId: 'bad channel' } }),
    i => ({ ...i, credentials: { ...i.credentials, category: 'MARKETING' } }),
    i => ({ ...i, credentials: { ...i.credentials, appKey: 'invalid key' } }),
    i => ({ ...i, credentials: { ...i.credentials, url: 'https://example.test' } })];
  for (const change of cases) {
    const t = new FakeTransport(); assert.equal((await new XiaomiAdapter(t).send(change(input()))).state, 'not_sent');
    assert.equal(t.requests.length, 0);
  }
});

test('Xiaomi enforces strict character and UTF-8 boundaries without truncation', async () => {
  for (const symbol of ['中', '🙂']) {
    const i = input(); i.content = { title: symbol.repeat(49), body: symbol.repeat(127) };
    assert.equal((await new XiaomiAdapter(new FakeTransport()).send(i)).state, 'provider_accepted');
  }
  for (const [field, value] of [['title', '中'.repeat(50)], ['body', '中'.repeat(128)],
    ['title', '🙂'.repeat(50)], ['body', '🙂'.repeat(128)], ['body', '\udfff'], ['body', 'x\u0000y']] as const) {
    const t = new FakeTransport(), i = input(); i.content[field] = value;
    assert.equal((await new XiaomiAdapter(t).send(i)).state, 'not_sent'); assert.equal(t.requests.length, 0);
  }
});

test('Xiaomi accepts documented object or encoded-string data only with consistent result and id', async () => {
  for (const data of [{ id: 'fake-id' }, JSON.stringify({ id: 'fake-id' })]) {
    const t = new FakeTransport(() => response({ result: 'ok', code: 0, data, info: 'raw token', trace_id: 'raw trace' }));
    const result = await new XiaomiAdapter(t).send(input()); assert.equal(result.state, 'provider_accepted');
    assert.equal(JSON.stringify(result).includes('raw'), false); assert.equal(JSON.stringify(result).includes('fake-id'), false);
  }
});

test('Xiaomi HTTP200 with vendor rejection is not accepted and internal errors are uncertain', async () => {
  for (const [reply, expected] of [
    [response({ result: 'error', code: 66007, reason: 'fake_xiaomi_regid' }), 'provider_rejected'],
    [response({ result: 'error', code: 27001 }), 'provider_rejected'],
    [response({ result: 'error', code: 21301 }), 'provider_rejected'],
    [response({ result: 'error', code: 10016 }, 400), 'provider_rejected'],
    [response({ result: 'error', code: 10001 }), 'delivery_unknown'],
    [response({ result: 'error', code: 65003 }), 'delivery_unknown'],
    [response({ result: 'error', code: 20301 }), 'delivery_unknown'],
    [response({ result: 'error', code: 99999 }), 'delivery_unknown'],
    [response({ result: 'error', code: 0, data: { id: 'id' } }), 'delivery_unknown'],
    [response({ result: 'ok', code: 10016, data: { id: 'id' } }), 'delivery_unknown'],
    [response({ result: 'ok', code: '0', data: { id: 'id' } }), 'delivery_unknown'],
    [response({ result: 'ok', code: 0 }), 'delivery_unknown'],
    [response({ result: 'ok', code: 0, data: { id: '' } }), 'delivery_unknown'],
    [response({ result: 'ok', code: 0, data: { id: 'id', invalid_regids: ['raw'] } }), 'delivery_unknown'],
    [response({ result: 'ok', code: 0, data: [{ id: 'id' }] }), 'delivery_unknown'],
    [response({ result: 'ok', code: 0, data: 'not-json' }), 'delivery_unknown'],
    [{ ...accepted(), status: 503 }, 'delivery_unknown'], [{ ...accepted(), status: 202 }, 'delivery_unknown'],
    [{ status: 200, body: '<html>' }, 'delivery_unknown'], [{ status: 400, body: '' }, 'delivery_unknown'],
    [{ status: 200, body: 'x'.repeat(16385) }, 'delivery_unknown'],
  ] as const) {
    const t = new FakeTransport(() => reply), result = await new XiaomiAdapter(t).send(input());
    assert.equal(result.state, expected); assert.equal(result.retryAutomatically, false); assert.equal(result.invalidToken, false);
    assert.equal(t.requests.length, 1); assert.equal(JSON.stringify(result).includes('fake_xiaomi_regid'), false);
  }
});

test('Xiaomi never retries lost responses and distinguishes disabled/invalid_request pre-network', async () => {
  for (const kind of ['network', 'oversized_response', 'disabled', 'invalid_request'] as const) {
    const t = new FakeTransport(() => { throw new PushTransportError(kind); });
    const result = await new XiaomiAdapter(t).send(input());
    assert.equal(result.state, ['disabled', 'invalid_request'].includes(kind) ? 'not_sent' : 'delivery_unknown');
    assert.equal(result.retryAutomatically, false); assert.equal(result.invalidToken, false); assert.equal(t.requests.length, 1);
  }
  const t = new FakeTransport(() => { throw Error('timeout fake-app-secret'); });
  const result = await new XiaomiAdapter(t).send(input());
  assert.equal(result.state, 'delivery_unknown'); assert.equal(JSON.stringify(result).includes('fake-app-secret'), false);
});
