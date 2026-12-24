import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { ApnsAdapter } from './apns.adapter';
import { ApnsAdapterInput, PushTransport, PushTransportError, PushTransportRequest, PushTransportResponse } from './push-adapter.types';

// Ephemeral synthetic credentials only; every transport below is an in-memory fake.
const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const keys = keyPair();
const pem = (key = keys.privateKey) => key.export({ type: 'pkcs8', format: 'pem' }).toString();
const INITIAL_TIME = Date.parse('2026-10-02T07:00:00.123Z');
const input = (): ApnsAdapterInput => ({
  organizerId: 101, configRevision: 1, attemptId: '10000000-0000-4000-8000-000000000001',
  provider: 'apns_sandbox', deviceToken: 'aB'.repeat(32), content: { title: '活动提醒', body: '你的活动即将开始' },
  credentials: { teamId: 'ABCDEFGHIJ', keyId: '0123456789', bundleId: 'org.example.dance.fixture', authKey: pem() },
});
type ApnsRequest = Extract<PushTransportRequest, { kind: 'apns' }>;
function fixture(response: PushTransportResponse = { status: 200, body: '' }) {
  let now = INITIAL_TIME;
  const calls: ApnsRequest[] = [];
  const transport: PushTransport = { execute: async request => {
    assert.equal(request.kind, 'apns'); calls.push(request as ApnsRequest); return response;
  } };
  return { calls, transport, adapter: new ApnsAdapter(transport, () => now), setNow: (value: number) => { now = value; } };
}
function decode(jwt: string) {
  const [header, claims, signature] = jwt.split('.');
  return { header: JSON.parse(Buffer.from(header, 'base64url').toString()), claims: JSON.parse(Buffer.from(claims, 'base64url').toString()),
    signature: Buffer.from(signature, 'base64url'), signed: Buffer.from(`${header}.${claims}`) };
}
const rejected = (code: string, invalidToken = false) => ({ state: 'provider_rejected', code, retryAutomatically: false, invalidToken });
const unknown = (code: string) => ({ state: 'delivery_unknown', code, retryAutomatically: false, invalidToken: false });

test('APNs uses an ES256 P1363 JWT with exactly the required headers and claims', async () => {
  const f = fixture(); const value = input();
  assert.deepEqual(await f.adapter.send(value), { state: 'provider_accepted', code: 'APNS_ACCEPTED', retryAutomatically: false, invalidToken: false });
  assert.equal(f.calls.length, 1);
  const request = f.calls[0]; const jwt = decode(request.authorization);
  assert.deepEqual(jwt.header, { alg: 'ES256', kid: value.credentials.keyId });
  assert.deepEqual(jwt.claims, { iss: value.credentials.teamId, iat: Math.floor(INITIAL_TIME / 1000) });
  assert.equal(jwt.signature.length, 64);
  assert.ok(verify('sha256', jwt.signed, { key: keys.publicKey, dsaEncoding: 'ieee-p1363' }, jwt.signature));
  assert.deepEqual({ ...request, authorization: '<jwt>' }, { kind: 'apns', environment: 'sandbox', deviceToken: value.deviceToken,
    authorization: '<jwt>', topic: value.credentials.bundleId, attemptId: value.attemptId,
    body: JSON.stringify({ aps: { alert: value.content } }) });
});

test('APNs uses explicit production routing and allowlists payload fields without mutating input', async () => {
  const f = fixture(); const value = input(); value.provider = 'apns_production';
  Object.assign(value.content, { data: 'ignored', url: 'https://invalid.example', sound: 'malicious' });
  Object.assign(value, { endpoint: 'https://invalid.example', aps: { 'content-available': 1 }, headers: { authorization: 'override' } });
  const before = structuredClone(value);
  Object.freeze(value.content); Object.freeze(value.credentials); Object.freeze(value);
  assert.equal((await f.adapter.send(value)).state, 'provider_accepted');
  assert.equal(f.calls[0].environment, 'production');
  assert.deepEqual(JSON.parse(f.calls[0].body), { aps: { alert: { title: value.content.title, body: value.content.body } } });
  assert.deepEqual(value, before);
});

test('APNs caches JWTs for less than 30 minutes and refreshes at the boundary', async () => {
  const f = fixture(); const value = input(); await f.adapter.send(value);
  f.setNow(INITIAL_TIME + 30 * 60 * 1000 - 1); await f.adapter.send(value);
  assert.equal(f.calls[0].authorization, f.calls[1].authorization);
  f.setNow(INITIAL_TIME + 30 * 60 * 1000); await f.adapter.send(value);
  assert.notEqual(f.calls[0].authorization, f.calls[2].authorization);
  assert.equal(decode(f.calls[2].authorization).claims.iat, Math.floor(INITIAL_TIME / 1000) + 1800);
});

test('APNs does not reuse future-dated cached JWTs after clock rollback', async () => {
  const f = fixture(); await f.adapter.send(input());
  f.setNow(INITIAL_TIME - 1000); await f.adapter.send(input());
  assert.equal(decode(f.calls[1].authorization).claims.iat, Math.floor(INITIAL_TIME / 1000) - 1);
  assert.notEqual(f.calls[0].authorization, f.calls[1].authorization);
});

test('APNs cache isolates owner, revision, environment, team, key ID and topic', async () => {
  const f = fixture(); const original = input(); await f.adapter.send(original);
  const changes: Array<(value: ApnsAdapterInput) => void> = [
    value => { value.organizerId++; }, value => { value.configRevision++; }, value => { value.provider = 'apns_production'; },
    value => { value.credentials.teamId = 'KLMNOPQRST'; }, value => { value.credentials.keyId = '9876543210'; },
    value => { value.credentials.bundleId = 'org.example.dance.second'; },
  ];
  for (let index = 0; index < changes.length; index++) {
    const value = input(); changes[index](value); f.setNow(INITIAL_TIME + (index + 1) * 1000);
    await f.adapter.send(value);
    assert.equal(decode(f.calls[index + 1].authorization).claims.iat, Math.floor(INITIAL_TIME / 1000) + index + 1);
  }
  await f.adapter.send(original);
  assert.equal(f.calls.at(-1).authorization, f.calls[0].authorization);
});

test('APNs same-ID private-key rotation never reuses the old JWT', async () => {
  const f = fixture(); const original = input(); await f.adapter.send(original);
  const replacement = keyPair(); const rotated = input(); rotated.credentials.authKey = pem(replacement.privateKey);
  await f.adapter.send(rotated);
  assert.notEqual(f.calls[0].authorization, f.calls[1].authorization);
  const jwt = decode(f.calls[1].authorization);
  assert.ok(verify('sha256', jwt.signed, { key: replacement.publicKey, dsaEncoding: 'ieee-p1363' }, jwt.signature));
  assert.equal(verify('sha256', jwt.signed, { key: keys.publicKey, dsaEncoding: 'ieee-p1363' }, jwt.signature), false);
  // Even after a cache hit would have been possible, malformed replacement keys fail closed.
  rotated.credentials.authKey = 'invalid replacement key';
  assert.equal((await f.adapter.send(rotated)).state, 'not_sent'); assert.equal(f.calls.length, 2);
});

test('APNs JWT cache is bounded to 128 entries with least-recently-used eviction', async () => {
  const f = fixture();
  for (let index = 1; index <= 128; index++) {
    const value = input(); value.organizerId = index; f.setNow(INITIAL_TIME + index * 1000); await f.adapter.send(value);
  }
  const first = f.calls[0].authorization; const second = f.calls[1].authorization;
  const value = input(); value.organizerId = 1; await f.adapter.send(value);
  assert.equal(f.calls.at(-1).authorization, first);
  value.organizerId = 129; await f.adapter.send(value);
  value.organizerId = 1; await f.adapter.send(value); assert.equal(f.calls.at(-1).authorization, first);
  value.organizerId = 2; await f.adapter.send(value); assert.notEqual(f.calls.at(-1).authorization, second);
  assert.equal(decode(f.calls.at(-1).authorization).claims.iat, Math.floor(INITIAL_TIME / 1000) + 128);
});

test('APNs rejects missing, malformed, public, wrong-algorithm and non-P256 keys before transport', async () => {
  const wrongCurve = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
  const wrongAlgorithm = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const encrypted = keys.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'ephemeral-test-passphrase' }).toString();
  const f = fixture();
  for (const authKey of [undefined, null, '', 'not a private key', 'x'.repeat(16385), publicKey, pem(wrongCurve.privateKey), pem(wrongAlgorithm.privateKey), encrypted]) {
    const value = input(); value.credentials.authKey = authKey as string;
    assert.deepEqual(await f.adapter.send(value), { state: 'not_sent', code: 'APNS_INVALID_CREDENTIALS', retryAutomatically: false, invalidToken: false });
  }
  assert.equal(f.calls.length, 0);
});

test('APNs rejects invalid base data, forged providers, paths and header injection before transport', async () => {
  const f = fixture();
  const mutations: Array<(value: any) => void> = [
    value => { value.organizerId = 0; }, value => { value.organizerId = 1.5; }, value => { value.configRevision = 0; },
    value => { value.attemptId = '10000000-0000-4000-8000-000000000001\r\nx-header: evil'; },
    value => { value.content = null; }, value => { value.content.title = ' '; }, value => { value.content.title = 't'.repeat(121); },
    value => { value.content.body = 'b'.repeat(2001); }, value => { value.provider = 'huawei'; },
    value => { value.provider = 'apns_sandbox\r\n'; }, value => { value.provider = 'https://invalid.example'; },
    value => { value.deviceToken = '../device'; }, value => { value.deviceToken = 'ab\r\nx-header: evil'; },
    value => { value.credentials = null; }, value => { value.credentials.keyId = '0123456789\r\n'; },
    value => { value.credentials.keyId = '012345678'; }, value => { value.credentials.teamId = 'abcdefghij'; },
    value => { value.credentials.teamId = 'ABCDEFGHIJ\n'; }, value => { value.credentials.bundleId = 'cn.example\r\nx: y'; },
    value => { value.credentials.bundleId = 'https://invalid.example'; }, value => { value.credentials.bundleId = 'cn..example'; },
    value => { value.credentials.bundleId = '*'; }, value => { value.credentials.bundleId = 'a'.repeat(129); },
  ];
  for (const mutate of mutations) { const value = input(); mutate(value); assert.equal((await f.adapter.send(value)).state, 'not_sent'); }
  for (const value of [undefined, null, {}, []]) assert.equal((await f.adapter.send(value as any)).state, 'not_sent');
  assert.equal(f.calls.length, 0);
});

test('APNs accepts variable-length hexadecimal tokens and applies only a defensive length cap', async () => {
  const f = fixture();
  for (const deviceToken of ['aB', '0'.repeat(32), 'abcdef'.repeat(43), 'F'.repeat(1024)]) {
    const value = input(); value.deviceToken = deviceToken; assert.equal((await f.adapter.send(value)).state, 'provider_accepted');
  }
  assert.equal(f.calls.length, 4);
  for (const deviceToken of ['', 'a', 'abc', 'g1', 'ab ', ' a', 'aa/bb', 'a'.repeat(1026), null]) {
    const value = input(); value.deviceToken = deviceToken as string; assert.equal((await f.adapter.send(value)).state, 'not_sent');
  }
  assert.equal(f.calls.length, 4);
});

test('APNs enforces the 4096-byte UTF-8 payload boundary after JSON serialization', async () => {
  const f = fixture(); const value = input(); value.content = { title: 't', body: '' };
  const overhead = Buffer.byteLength(JSON.stringify({ aps: { alert: value.content } }), 'utf8');
  const available = 4096 - overhead;
  value.content.body = '界'.repeat(Math.floor(available / 3)) + 'a'.repeat(available % 3);
  assert.ok(value.content.body.length <= 2000);
  assert.equal((await f.adapter.send(value)).state, 'provider_accepted');
  assert.equal(Buffer.byteLength(f.calls[0].body, 'utf8'), 4096);
  value.content.body += 'a';
  assert.equal((await f.adapter.send(value)).code, 'APNS_PAYLOAD_TOO_LARGE');
  value.content = { title: 't'.repeat(120), body: '"'.repeat(2000) };
  assert.equal((await f.adapter.send(value)).code, 'APNS_PAYLOAD_TOO_LARGE');
  assert.equal(f.calls.length, 1);
});

test('APNs maps allowlisted 400/403/410/413/429 reasons without automatic retries', async () => {
  const cases: Array<[number, string, string, boolean?]> = [
    [400, 'BadDeviceToken', 'APNS_BAD_DEVICE_TOKEN'], [400, 'DeviceTokenNotForTopic', 'APNS_TOKEN_TOPIC_MISMATCH'],
    [403, 'InvalidProviderToken', 'APNS_AUTH_REJECTED'], [403, 'ExpiredProviderToken', 'APNS_AUTH_EXPIRED'],
    [403, 'Forbidden', 'APNS_AUTH_REJECTED'], [410, 'Unregistered', 'APNS_TOKEN_UNREGISTERED', true],
    [410, 'ExpiredToken', 'APNS_TOKEN_EXPIRED', true], [413, 'PayloadTooLarge', 'APNS_PAYLOAD_TOO_LARGE'],
    [429, 'TooManyRequests', 'APNS_RATE_LIMITED'], [429, 'TooManyProviderTokenUpdates', 'APNS_AUTH_RATE_LIMITED'],
  ];
  for (const [status, reason, code, invalidToken = false] of cases) {
    const f = fixture({ status, body: JSON.stringify({ reason, timestamp: 0, untrusted: 'not-returned' }) });
    assert.deepEqual(await f.adapter.send(input()), rejected(code, invalidToken)); assert.equal(f.calls.length, 1);
  }
});

test('APNs never marks a token invalid for unknown, prototype-named or mismatched reasons', async () => {
  for (const [status, reason] of [[400, 'Unregistered'], [403, 'ExpiredToken'], [410, 'BadDeviceToken'],
    [410, 'new-future-reason'], [400, 'constructor'], [400, '__proto__']]) {
    const f = fixture({ status: status as number, body: JSON.stringify({ reason }) });
    assert.deepEqual(await f.adapter.send(input()), rejected('APNS_REJECTED')); assert.equal(f.calls.length, 1);
  }
});

test('APNs treats 5xx, malformed responses and unexpected statuses as unknown', async () => {
  for (const status of [500, 502, 503, 599]) {
    const f = fixture({ status, body: JSON.stringify({ reason: 'Unregistered' }) });
    assert.deepEqual(await f.adapter.send(input()), unknown('APNS_PROVIDER_UNAVAILABLE')); assert.equal(f.calls.length, 1);
  }
  const responses: any[] = [null, undefined, {}, { status: 200, body: '{}' }, { status: '200', body: '' },
    { status: 400.5, body: '{}' }, { status: 204, body: '' }, { status: 301, body: '' }, { status: 600, body: '' },
    ...['not-json', '', 'null', '[]', '{}', '{"reason":1}', '{"reason":null}'].map(body => ({ status: 400, body })),
    { status: 410, body: 'x'.repeat(16385) }, { status: 410, body: { reason: 'Unregistered' } }];
  for (const response of responses) {
    let attempts = 0;
    const adapter = new ApnsAdapter({ execute: async () => { attempts++; return response; } }, () => INITIAL_TIME);
    assert.deepEqual(await adapter.send(input()), unknown('APNS_INVALID_RESPONSE')); assert.equal(attempts, 1);
  }
});

test('APNs transport guards are not-sent; network and uncertain errors are unknown with no retry', async () => {
  const failures: Array<[unknown, string, string]> = [
    [new PushTransportError('disabled'), 'not_sent', 'APNS_TRANSPORT_DISABLED'],
    [new PushTransportError('invalid_request'), 'not_sent', 'APNS_INVALID_REQUEST'],
    [new PushTransportError('network'), 'delivery_unknown', 'APNS_TRANSPORT_FAILURE'],
    [new PushTransportError('oversized_response'), 'delivery_unknown', 'APNS_TRANSPORT_FAILURE'],
    [new Error('private-key-and-device-token-must-not-leak'), 'delivery_unknown', 'APNS_TRANSPORT_FAILURE'],
    [{ kind: 'disabled', message: 'untrusted-error' }, 'delivery_unknown', 'APNS_TRANSPORT_FAILURE'],
  ];
  for (const [error, state, code] of failures) {
    let attempts = 0;
    const adapter = new ApnsAdapter({ execute: async () => { attempts++; throw error; } });
    assert.deepEqual(await adapter.send(input()), { state, code, retryAutomatically: false, invalidToken: false });
    assert.equal(attempts, 1);
  }
});

test('APNs outcomes never echo keys, JWTs, device tokens, content or raw provider messages', async () => {
  const value = input(); const f = fixture({ status: 400, body: JSON.stringify({ reason: 'PRIVATE_PROVIDER_REASON',
    key: value.credentials.authKey, token: value.deviceToken, content: value.content }) });
  const result = await f.adapter.send(value); const serialized = JSON.stringify(result);
  assert.deepEqual(result, rejected('APNS_REJECTED'));
  for (const sensitive of [value.credentials.authKey, value.deviceToken, value.content.title, value.content.body,
    'PRIVATE_PROVIDER_REASON', f.calls[0].authorization]) assert.equal(serialized.includes(sensitive), false);
});
