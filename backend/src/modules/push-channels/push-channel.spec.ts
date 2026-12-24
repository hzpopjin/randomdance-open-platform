import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Global, Module, NotFoundException, ServiceUnavailableException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, FindOperator, getMetadataArgsStorage } from 'typeorm';
import { CATALOG, catalog, exact, parseFields, revision } from './push-channel.catalog';
import { PushChannel, PushChannelLog } from './push-channel.entity';
import { PushActor, PushChannelService } from './push-channel.service';
import { PushChannelModule } from './push-channel.module';
import { PushSecretService } from './push-secret.service';
import { PushTestAdapter } from './push-test.adapter';
import { JwtStrategy } from '../auth/jwt.strategy';
import { JWT_IDENTITY_VERSION, JWT_SCOPE } from '../auth/auth.constants';
import { User } from '../users/entities/user.entity';
import { SystemLogService } from '../system-logs/system-log.service';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { ResponseInterceptor } from '../../common/interceptors/response.interceptor';

const alice: PushActor = { id: 101, role: 2, status: 1, is_guest: 0 };
const bob: PushActor = { id: 202, role: 2, status: 1, is_guest: 0 };
const admin: PushActor = { id: 303, role: 1, status: 1, is_guest: 0 };
// Synthetic fixture values only. These never contact a vendor or external server.
const TEST_KEY = Buffer.alloc(32, 0x5a).toString('base64');
const SECRET = 'fixture-only-vendor-secret-avoid-echo';
const KEY_ONE = '10000000-0000-4000-8000-000000000001';
const KEY_TWO = '10000000-0000-4000-8000-000000000002';
const clone = <T>(value: T): T => structuredClone(value);
const androidFields = () => ({ appId: '123456', packageName: 'org.example.dance.fixture', channelId: 'dance-reminders', marketingChannelId: '', category: 'TODO', marketingCategory: '' });
const updateBody = (revision = 0, mode = 'dry_run') => ({ revision, mode, fields: androidFields(), secrets: { appSecret: SECRET } });
const dryBody = (revision = 1, scenario = 'accepted', idempotencyKey = KEY_ONE) => ({ revision, scenario, idempotencyKey });
const rejected = (fn: () => unknown, error: any) => assert.rejects(async () => fn(), error);
const cryptoFixture = (key: unknown = TEST_KEY) => new PushSecretService({ get: () => key } as any);

/**
 * Serial, rollback-capable in-memory transaction double. It checks service-level
 * lock/transaction requests and race outcomes under serialization, NOT MySQL
 * locking, isolation, deadlocks, migrations, or durability.
 */
function fixture() {
  const state = { channels: [] as any[], logs: [] as any[], nextChannel: 1, nextLog: 1 };
  const calls: any[] = [];
  let failure: { at: string; error: unknown } | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const matches = (row: any, where: any) => Object.entries(where).every(([key, value]) => value instanceof FindOperator ? value.type === 'lessThan' && row[key] < value.value : row[key] === value);
  const fail = (at: string) => { if (failure?.at === at) { const error = failure.error; failure = undefined; throw error; } };
  const repository = (target: unknown) => {
    const table = target === PushChannel ? 'channels' : 'logs';
    return {
      create: (input: any) => clone(input),
      find: async (options: any) => {
        calls.push({ action: `${table}.find`, options }); fail(`${table}.find`);
        let rows = state[table].filter(row => matches(row, options.where));
        if (options.order?.id === 'DESC') rows = [...rows].sort((a, b) => b.id - a.id);
        return rows.slice(0, options.take ?? rows.length).map(row => { const result = clone(row); if (table === 'channels') delete result.secrets_ciphertext; return result; });
      },
      findOne: async (options: any) => {
        calls.push({ action: `${table}.findOne`, options }); fail(`${table}.findOne`);
        const row = state[table].find(row => matches(row, options.where));
        if (!row) return null;
        const result = clone(row); if (table === 'channels') delete result.secrets_ciphertext; return result;
      },
      createQueryBuilder: (alias: string) => {
        const query: any = { action: 'channels.lockedRead', alias };
        const qb = {
          addSelect: (value: string) => { query.select = value; return qb; },
          where: (sql: string, params: any) => { query.sql = sql; query.params = params; return qb; },
          setLock: (mode: string) => { query.lock = mode; return qb; },
          getOne: async () => { calls.push(clone(query)); fail('channels.lockedRead'); const row = state.channels.find(row => row.organizer_id === query.params.owner && row.provider === query.params.provider); return row ? clone(row) : null; },
        };
        return qb;
      },
      save: async (input: any) => {
        calls.push({ action: `${table}.save` }); fail(`${table}.save`);
        const rows = state[table];
        if (table === 'channels' && rows.some(row => row.id !== input.id && row.organizer_id === input.organizer_id && row.provider === input.provider)) throw { code: 'ER_DUP_ENTRY', parameters: [SECRET] };
        if (table === 'logs' && input.idempotency_key && rows.some(row => row.organizer_id === input.organizer_id && row.idempotency_key === input.idempotency_key)) throw { driverError: { code: 'ER_DUP_ENTRY' }, parameters: [SECRET] };
        const value = { ...clone(input), id: input.id || (table === 'channels' ? state.nextChannel++ : state.nextLog++), created_at: input.created_at || new Date('2026-10-02T00:00:00.000Z'), updated_at: new Date('2026-10-02T00:01:00.000Z') };
        const index = rows.findIndex(row => row.id === value.id); if (index < 0) rows.push(value); else rows[index] = value;
        return clone(value);
      },
    };
  };
  const db = {
    entityMetadatas: [], options: { type: 'mysql' }, getRepository: repository,
    transaction: (isolation: string, action: (manager: any) => Promise<any>) => {
      const work = queue.then(async () => {
        calls.push({ action: 'transaction', isolation }); const before = clone(state);
        try { const result = await action({ getRepository: repository }); calls.push({ action: 'commit' }); return result; }
        catch (error) { Object.assign(state, before); calls.push({ action: 'rollback' }); throw error; }
      });
      queue = work.catch(() => undefined); return work;
    },
  };
  const crypto = cryptoFixture();
  const service = new PushChannelService(db as any, crypto);
  return { state, calls, db, crypto, service, failNext: (at: string, error: unknown) => { failure = { at, error }; } };
}

test('catalog exposes exactly seven non-live provider schemas; secrets are non-selectable with owner-scoped uniqueness', () => {
  assert.deepEqual(CATALOG.map(row => row.provider), ['apns_sandbox', 'apns_production', 'huawei', 'oppo', 'vivo', 'xiaomi', 'honor']);
  for (const schema of CATALOG) {
    assert.ok(schema.secretFields.length); assert.ok(schema.requiredSecrets.every(key => schema.secretFields.includes(key)));
    assert.ok(schema.requiredFields.every(key => schema.fields.includes(key)));
    assert.ok(schema.secretFields.every(key => !schema.fields.includes(key)));
  }
  const metadata = getMetadataArgsStorage();
  assert.equal(metadata.columns.find(column => column.target === PushChannel && column.propertyName === 'secrets_ciphertext')?.options.select, false);
  assert.ok(metadata.indices.some(index => index.target === PushChannel && index.unique && JSON.stringify(index.columns) === JSON.stringify(['organizer_id', 'provider'])));
  assert.ok(metadata.indices.some(index => index.target === PushChannelLog && index.unique && JSON.stringify(index.columns) === JSON.stringify(['organizer_id', 'idempotency_key'])));
});

test('authorization rejects ordinary, guest, disabled, malformed, and anonymous actors on every service operation', async () => {
  const { service, calls } = fixture();
  for (const actor of [undefined, null, { id: 101, role: 0 }, { ...alice, is_guest: 1 }, { ...admin, is_guest: 1 }, { ...alice, status: 0 }, { ...admin, status: 0 }, { id: 101, role: '2' }, { id: 0, role: 2 }, { id: '101', role: 2 }, { id: 1.5, role: 2 }, { id: NaN, role: 1 }]) {
    for (const invoke of [() => service.list(actor as any), () => service.logs({}, actor as any), () => service.update('huawei', updateBody(), actor as any), () => service.dryRun('huawei', dryBody(), actor as any)]) await rejected(invoke, ForbiddenException);
  }
  assert.deepEqual(calls, []);
});

test('every owner has isolated config and audit rows, including admins, with server-chosen ownership', async () => {
  const { service, state, calls } = fixture();
  await service.update('huawei', updateBody(), alice);
  await service.dryRun('huawei', dryBody(), alice);
  for (const actor of [bob, admin]) {
    const list = await service.list(actor);
    assert.equal(list.configs.length, 7); assert.ok(list.configs.every(row => row.revision === 0 && row.mode === 'disabled'));
    assert.deepEqual(await service.logs({}, actor), { items: [], nextBefore: null });
    await rejected(() => service.dryRun('huawei', dryBody(), actor), NotFoundException);
    await service.update('huawei', updateBody(), actor);
    await service.dryRun('huawei', dryBody(), actor); // key reuse by another owner is allowed
  }
  assert.deepEqual(state.channels.map(row => row.organizer_id), [101, 202, 303]);
  for (const actor of [alice, bob, admin]) {
    const logs = await service.logs({}, actor); assert.equal(logs.items.length, 2);
    assert.ok(logs.items.every(item => state.logs.find(row => row.id === item.id).organizer_id === actor.id));
  }
  for (const call of calls.filter(call => call.options?.where)) assert.ok(Number.isSafeInteger(call.options.where.organizer_id));
  for (const call of calls.filter(call => call.action === 'channels.lockedRead')) {
    assert.match(call.sql, /organizer_id = :owner AND c.provider = :provider/); assert.ok([101, 202, 303].includes(call.params.owner));
  }
});

test('strict update envelope rejects injected owner, live-mode, response, audit and secret fields before storage', async () => {
  const { service, calls } = fixture();
  for (const field of ['owner', 'organizer_id', 'id', 'provider', 'status', 'created_by', 'updated_at', 'secret_presence', 'hasSecrets', 'secrets_ciphertext', 'appSecret', 'live_send_available', 'deviceToken', '__proto__']) {
    const body = JSON.parse(JSON.stringify(updateBody())); Object.defineProperty(body, field, { value: SECRET, enumerable: true });
    await rejected(() => service.update('huawei', body, alice), BadRequestException);
  }
  await rejected(() => service.update('huawei', { ...updateBody(), mode: 'live' }, alice), ForbiddenException);
  for (const mode of ['production', 'enabled', true, 1, null, undefined]) await rejected(() => service.update('huawei', { ...updateBody(), mode }, alice), BadRequestException);
  for (const body of [null, [], 'text', 1, Object.create(updateBody())]) await rejected(() => service.update('huawei', body, alice), BadRequestException);
  for (const provider of ['apns', 'live', '', 'HUAWEI', 'constructor', '__proto__']) await rejected(() => service.update(provider, updateBody(), alice), BadRequestException);
  for (const fields of [{ ...androidFields(), appSecret: SECRET }, { ...androidFields(), organizer_id: '202' }, { ...androidFields(), token: SECRET }, Object.create(androidFields())]) await rejected(() => service.update('huawei', { ...updateBody(), fields }, alice), BadRequestException);
  for (const secrets of [{ ...updateBody().secrets, token: SECRET }, { authKey: SECRET }, null, [], Object.create({ appSecret: SECRET }), JSON.parse('{"__proto__":"blocked"}')]) await rejected(() => service.update('huawei', { ...updateBody(), secrets }, alice), BadRequestException);
  assert.deepEqual(calls, []);
});

test('metadata rejects arbitrary URLs, PEMs, payloads, unsafe lengths and invalid provider-specific identifiers', () => {
  const huawei = catalog('huawei'), apns = catalog('apns_sandbox'), vivo = catalog('vivo');
  for (const appId of ['.', '..', 'https://vendor.example', '-----BEGIN PRIVATE KEY-----\nfixture', '<script>x</script>', 'with space', '\n', 'x'.repeat(129), 42, {}, []]) assert.throws(() => parseFields({ appId }, huawei), BadRequestException);
  for (const teamId of ['lowercase1', 'ABC123', 'ABCDEFGHIJK', 'ABCDEF_123']) assert.throws(() => parseFields({ teamId }, apns), BadRequestException);
  assert.equal(parseFields({ teamId: 'ABCDEF1234', keyId: 'A1B2C3D4E5', bundleId: 'org.example.dance.fixture' }, apns).teamId, 'ABCDEF1234');
  for (const fields of [{ appId: 'abc' }, { category: '2' }, { category: 'system' }, { marketingCategory: '1' }, { marketingCategory: 'false' }]) assert.throws(() => parseFields(fields, vivo), BadRequestException);
  assert.equal(parseFields({ appId: '123', templateId: 'fixture-template' }, vivo).templateId, 'fixture-template');
  assert.throws(() => parseFields({ category: '1' }, vivo), BadRequestException);
  assert.equal(parseFields({ category: 'TODO' }, catalog('oppo')).category, 'TODO');
  assert.throws(() => parseFields({ category: 'IM' }, catalog('oppo')), BadRequestException);
  assert.equal(parseFields({}, huawei).appId, '');
  assert.throws(() => exact(Object.create({ x: 1 }), ['x']), BadRequestException);
  for (const value of [-1, 1.1, '1', null, NaN, Infinity, 2147483647]) assert.throws(() => revision(value, true), BadRequestException);
  assert.equal(revision(0, true), 0); assert.throws(() => revision(0), BadRequestException);
});

test('all seven provider configurations support validated local-only round trips with distinct APNs environments', async () => {
  const { service, state, crypto } = fixture();
  const authKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  for (const [index, schema] of CATALOG.entries()) {
    const fields = schema.platform === 'ios' ? { teamId: 'ABCDEF1234', keyId: 'A1B2C3D4E5', bundleId: 'org.example.dance.fixture' } : schema.provider === 'vivo' ? { appId:'123456',packageName:'org.example.dance.fixture',templateId:'fixture-template' } : androidFields();
    const secrets = Object.fromEntries(schema.secretFields.map(key => [key, key === 'authKey' ? authKey : `fixture-only-${key}-${schema.provider}`]));
    const saved = await service.update(schema.provider, { revision: 0, mode: 'dry_run', fields, secrets }, alice);
    assert.equal(saved.configured, true); assert.equal(saved.live_send_available, false); assert.equal(saved.revision, 1);
    assert.ok(Object.values(saved.hasSecrets).every(value => value === true));
    assert.deepEqual(crypto.decrypt(state.channels[index].secrets_ciphertext, alice.id, schema.provider), secrets);
    const result = await service.dryRun(schema.provider, dryBody(1, 'accepted', `10000000-0000-4000-8000-00000000000${index + 1}`), alice);
    assert.equal(result.provider, schema.provider); assert.equal(result.code, 'DRY_RUN_ACCEPTED'); assert.equal(result.simulated, true);
  }
  const list = await service.list(alice); assert.ok(list.configs.every(row => row.configured));
  assert.ok(!JSON.stringify([list, await service.logs({}, alice)]).includes('BEGIN PRIVATE KEY'));
  assert.throws(() => crypto.decrypt(state.channels[0].secrets_ciphertext, alice.id, 'apns_production'), ServiceUnavailableException);
});

test('AES-GCM randomized ciphertext is bound to both owner and provider and fails closed on tamper, wrong/missing keys', () => {
  const crypto = cryptoFixture(), value = { appSecret: SECRET };
  const first = crypto.encrypt(value, alice.id, 'huawei'), second = crypto.encrypt(value, alice.id, 'huawei');
  assert.match(first, /^v1\.[^.]+\.[^.]+\.[^.]+$/); assert.notEqual(first, second); assert.ok(!first.includes(SECRET));
  assert.deepEqual(crypto.decrypt(first, alice.id, 'huawei'), value);
  for (const [owner, provider] of [[bob.id, 'huawei'], [alice.id, 'xiaomi']]) assert.throws(() => crypto.decrypt(first, owner as number, provider as string), ServiceUnavailableException);
  const parts = first.split('.');
  for (const index of [1, 2, 3]) { const changed = [...parts], bytes = Buffer.from(changed[index], 'base64'); bytes[0] ^= 1; changed[index] = bytes.toString('base64'); assert.throws(() => crypto.decrypt(changed.join('.'), alice.id, 'huawei'), ServiceUnavailableException); }
  for (const malformed of ['plaintext', first + '.extra', first.replace(/^v1/, 'v2'), 'v1....', 'v1.a.b.c']) assert.throws(() => crypto.decrypt(malformed, alice.id, 'huawei'), ServiceUnavailableException);
  for (const key of [null, '', 'not-base64', Buffer.alloc(16).toString('base64'), Buffer.alloc(33).toString('base64')]) {
    const unavailable = cryptoFixture(key); assert.throws(() => unavailable.encrypt(value, alice.id, 'huawei'), ServiceUnavailableException);
    assert.throws(() => unavailable.decrypt(first, alice.id, 'huawei'), ServiceUnavailableException);
  }
  assert.throws(() => cryptoFixture(Buffer.alloc(32, 0x33).toString('base64')).decrypt(first, alice.id, 'huawei'), ServiceUnavailableException);
  assert.deepEqual(crypto.decrypt(null, alice.id, 'huawei'), {});
});

test('secret patch semantics preserve omissions, clear explicit null, reject masked/blank/invalid secrets and APNs key types', () => {
  const crypto = cryptoFixture(), schema = catalog('huawei'), existing = { appSecret: SECRET };
  assert.deepEqual(crypto.merge(undefined, existing, schema), existing); assert.deepEqual(crypto.merge({}, existing, schema), existing);
  assert.deepEqual(crypto.merge({ appSecret: null }, existing, schema), {}); assert.deepEqual(existing, { appSecret: SECRET });
  for (const value of ['', ' ', '***', '••••', ' *** ', 'white space', '\nabc', false, 1, [], {}, 'x'.repeat(4097)]) assert.throws(() => crypto.merge({ appSecret: value }, existing, schema), BadRequestException);
  const apns = catalog('apns_sandbox');
  const good = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  assert.equal(crypto.merge({ authKey: good }, {}, apns).authKey, good);
  const badCurve = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const sec1 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'sec1' }).toString();
  const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  for (const authKey of ['fixture-invalid-pem', '-----BEGIN PRIVATE KEY-----\ninvalid\n-----END PRIVATE KEY-----', badCurve, sec1, rsa, 'x'.repeat(16385)]) assert.throws(() => crypto.merge({ authKey }, {}, apns), BadRequestException);
});

test('storage contains encrypted secrets only; config and logs never echo plaintext, ciphertext, ownership or idempotency inputs', async () => {
  const { service, state, crypto } = fixture();
  const saved = await service.update('huawei', updateBody(), alice);
  assert.equal(saved.configured, true); assert.deepEqual(saved.hasSecrets, { appSecret: true }); assert.equal(saved.live_send_available, false);
  assert.deepEqual(crypto.decrypt(state.channels[0].secrets_ciphertext, alice.id, 'huawei'), { appSecret: SECRET });
  assert.ok(!JSON.stringify(state.channels).includes(SECRET));
  const result = await service.dryRun('huawei', dryBody(), alice);
  const publicJson = JSON.stringify([saved, result, await service.list(alice), await service.logs({}, alice)]);
  for (const denied of [SECRET, state.channels[0].secrets_ciphertext, 'secrets_ciphertext', 'organizer_id', 'idempotency_key', KEY_ONE]) assert.ok(!publicJson.includes(denied), `public result contains ${denied}`);
  assert.ok(!JSON.stringify(state.logs).includes(SECRET)); assert.ok(!JSON.stringify(state.logs).includes('secrets_ciphertext'));
});

test('omitted and empty secret patches preserve ciphertext; null clears it and incomplete dry-run saves roll back', async () => {
  const { service, state } = fixture();
  await service.update('huawei', updateBody(), alice); const encrypted = state.channels[0].secrets_ciphertext;
  const withoutSecrets: any = updateBody(1); delete withoutSecrets.secrets;
  await service.update('huawei', withoutSecrets, alice); assert.equal(state.channels[0].secrets_ciphertext, encrypted);
  await service.update('huawei', { ...updateBody(2), secrets: {} }, alice); assert.equal(state.channels[0].secrets_ciphertext, encrypted);
  const before = clone(state);
  await rejected(() => service.update('huawei', { ...updateBody(3), secrets: { appSecret: null } }, alice), BadRequestException);
  assert.deepEqual(state, before);
  const cleared = await service.update('huawei', { ...updateBody(3, 'disabled'), secrets: { appSecret: null } }, alice);
  assert.equal(cleared.configured, false); assert.equal(cleared.hasSecrets.appSecret, false); assert.equal(state.channels[0].secrets_ciphertext, null);
  await rejected(() => service.update('huawei', { revision: 4, mode: 'dry_run', fields: androidFields() }, alice), BadRequestException);
});

test('key-loss recovery permits complete secret clear or replacement, but partial patches must authenticate old ciphertext', async () => {
  const f = fixture();
  const initial = { ...updateBody(), secrets: { appKey: 'fixture-only-app-key', appSecret: SECRET } };
  await f.service.update('oppo', initial, alice);
  const original = clone(f.state);
  const missingKey = new PushChannelService(f.db as any, cryptoFixture(null));
  await rejected(() => missingKey.update('oppo', { ...initial, revision: 1, secrets: { appSecret: null } }, alice), ServiceUnavailableException);
  assert.deepEqual(f.state, original);
  await rejected(() => missingKey.update('oppo', { ...initial, revision: 1 }, alice), ServiceUnavailableException);
  assert.deepEqual(f.state, original);
  const wrongCrypto = cryptoFixture(Buffer.alloc(32, 0x34).toString('base64'));
  const wrongKey = new PushChannelService(f.db as any, wrongCrypto);
  await rejected(() => wrongKey.update('oppo', { ...initial, revision: 1, secrets: { appSecret: 'fixture-only-replacement' } }, alice), ServiceUnavailableException);
  assert.deepEqual(f.state, original);
  const recovered = await wrongKey.update('oppo', { ...initial, revision: 1 }, alice);
  assert.equal(recovered.revision, 2); assert.equal(recovered.configured, true);
  assert.deepEqual(wrongCrypto.decrypt(f.state.channels[0].secrets_ciphertext, alice.id, 'oppo'), initial.secrets);
  const cleared = await missingKey.update('oppo', { ...initial, revision: 2, mode: 'disabled', secrets: { appKey: null, appSecret: null } }, alice);
  assert.deepEqual(cleared.hasSecrets, { appKey: false, appSecret: false }); assert.equal(cleared.configured, false);
  assert.equal(f.state.channels[0].secrets_ciphertext, null);
});

test('required provider fields and secrets gate dry-run while disabled incomplete drafts are allowed', async () => {
  for (const schema of CATALOG) {
    const { service } = fixture();
    const saved = await service.update(schema.provider, { revision: 0, mode: 'disabled', fields: {} }, alice);
    assert.equal(saved.configured, false); assert.equal(saved.mode, 'disabled');
    await rejected(() => service.update(schema.provider, { revision: 1, mode: 'dry_run', fields: {} }, alice), BadRequestException);
  }
  const { service } = fixture();
  await rejected(() => service.update('xiaomi', { ...updateBody(), fields: { appId: '123', packageName: 'fixture.app' } }, alice), BadRequestException);
  for (const provider of ['oppo', 'vivo', 'honor']) await rejected(() => service.update(provider, updateBody(), alice), BadRequestException);
});

test('revision conflicts and serialized concurrent writes produce one winner, request write locks, and roll back log failures', async () => {
  const { service, state, calls, failNext } = fixture();
  await service.update('huawei', updateBody(), alice);
  const results = await Promise.allSettled([service.update('huawei', updateBody(1), alice), service.update('huawei', updateBody(1), alice)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result => result.status === 'rejected' && result.reason instanceof ConflictException).length, 1);
  assert.equal(state.channels[0].revision, 2); assert.equal(state.logs.length, 2);
  await rejected(() => service.update('huawei', updateBody(1), alice), ConflictException);
  for (const call of calls.filter(call => call.action === 'transaction')) assert.equal(call.isolation, 'READ COMMITTED');
  for (const call of calls.filter(call => call.action === 'channels.lockedRead')) { assert.equal(call.lock, 'pessimistic_write'); assert.equal(call.select, 'c.secrets_ciphertext'); }
  const before = clone(state); failNext('logs.save', new Error(`SQL insert parameters ${SECRET}`));
  await rejected(() => service.update('huawei', updateBody(2), alice), ServiceUnavailableException); assert.deepEqual(state, before);
});

test('database and duplicate-key errors are replaced with fixed errors without secret messages, parameters, causes or stack leakage', async () => {
  for (const [at, invoke] of [
    ['channels.find', (s: PushChannelService) => s.list(alice)], ['logs.find', (s: PushChannelService) => s.logs({}, alice)],
    ['channels.lockedRead', (s: PushChannelService) => s.update('huawei', updateBody(), alice)],
    ['channels.save', (s: PushChannelService) => s.update('huawei', updateBody(), alice)],
    ['logs.save', (s: PushChannelService) => s.update('huawei', updateBody(), alice)],
  ] as const) {
    const { service, failNext } = fixture(); const error: any = new Error(`SQL query text ${SECRET}`); error.parameters = [SECRET]; error.driverError = { sqlMessage: SECRET };
    failNext(at, error);
    await assert.rejects(async () => invoke(service), (caught: any) => { assert.ok(caught instanceof ServiceUnavailableException); assert.ok(!JSON.stringify(caught).includes(SECRET)); assert.ok(!String(caught.stack).includes(SECRET)); assert.equal(caught.cause, undefined); return true; });
  }
  for (const error of [{ code: 'ER_DUP_ENTRY', message: SECRET }, { driverError: { code: 'ER_DUP_ENTRY', sqlMessage: SECRET } }]) {
    const { service, failNext } = fixture(); failNext('channels.save', error);
    await assert.rejects(async () => service.update('huawei', updateBody(), alice), (caught: any) => caught instanceof ConflictException && !JSON.stringify(caught).includes(SECRET));
  }
});

test('dry-run emits fixed simulated states, never decrypts credentials, and replays one log for concurrent identical requests', async () => {
  const { service, state, calls, crypto } = fixture(); await service.update('huawei', updateBody(), alice);
  crypto.decrypt = () => { throw new Error('dry-run must not access a provider credential'); };
  const results = await Promise.all(Array.from({ length: 5 }, () => service.dryRun('huawei', dryBody(), alice)));
  assert.ok(results.every(result => result.id === results[0].id)); assert.equal(state.logs.filter(row => row.operation === 'dry_run').length, 1);
  assert.deepEqual({ status: results[0].status, code: results[0].code, simulated: results[0].simulated }, { status: 'simulated_success', code: 'DRY_RUN_ACCEPTED', simulated: true });
  const failed = await service.dryRun('huawei', dryBody(1, 'rejected', KEY_TWO), alice);
  assert.equal(failed.status, 'simulated_failure'); assert.equal(failed.code, 'DRY_RUN_REJECTED'); assert.equal(failed.simulated, true);
  assert.deepEqual(new PushTestAdapter().run('accepted'), { status: 'simulated_success', code: 'DRY_RUN_ACCEPTED' });
  assert.deepEqual(new PushTestAdapter().run('rejected'), { status: 'simulated_failure', code: 'DRY_RUN_REJECTED' });
  for (const call of calls.filter(call => call.action === 'channels.findOne')) assert.deepEqual(call.options.lock, { mode: 'pessimistic_write' });
});

test('dry-run rejects stale, disabled, cross-provider and changed-payload keys; exact prior replay survives later config edits', async () => {
  const { service, state } = fixture(); await service.update('huawei', updateBody(), alice);
  const first = await service.dryRun('huawei', dryBody(), alice);
  await rejected(() => service.dryRun('huawei', dryBody(1, 'rejected'), alice), ConflictException);
  await rejected(() => service.dryRun('huawei', dryBody(2), alice), ConflictException);
  await service.update('xiaomi', updateBody(), alice);
  await rejected(() => service.dryRun('xiaomi', dryBody(), alice), ConflictException);
  await service.update('huawei', updateBody(1, 'disabled'), alice);
  assert.deepEqual(await service.dryRun('huawei', dryBody(), alice), first);
  await rejected(() => service.dryRun('huawei', dryBody(1, 'accepted', KEY_TWO), alice), ConflictException);
  await rejected(() => service.dryRun('huawei', dryBody(2, 'accepted', KEY_TWO), alice), ConflictException);
  assert.equal(state.logs.filter(row => row.operation === 'dry_run').length, 1);
});

test('serialized update versus dry-run races bind simulation to the locked revision and commit both audit/config atomically', async () => {
  for (const simulateFirst of [false, true]) {
    const { service, state } = fixture(); await service.update('huawei', updateBody(), alice);
    const simulate = () => service.dryRun('huawei', dryBody(), alice);
    const disable = () => service.update('huawei', updateBody(1, 'disabled'), alice);
    const results = await Promise.allSettled(simulateFirst ? [simulate(), disable()] : [disable(), simulate()]);
    assert.equal(state.channels[0].revision, 2); assert.equal(state.channels[0].mode, 'disabled');
    assert.equal(results[0].status, 'fulfilled');
    if (simulateFirst) {
      assert.equal(results[1].status, 'fulfilled'); assert.equal(state.logs.filter(row => row.operation === 'dry_run').length, 1);
      assert.equal(state.logs.find(row => row.operation === 'dry_run').config_revision, 1);
    } else {
      assert.ok(results[1].status === 'rejected' && results[1].reason instanceof ConflictException);
      assert.equal(state.logs.filter(row => row.operation === 'dry_run').length, 0);
    }
  }
});

test('dry-run validates exact request keys, lowercase UUIDv4, fixed scenarios and revisions before any transaction', async () => {
  const { service, calls } = fixture();
  for (const field of ['organizer_id', 'owner', 'deviceToken', 'title', 'body', 'payload', 'secrets', 'mode', 'live', 'provider']) await rejected(() => service.dryRun('huawei', { ...dryBody(), [field]: SECRET }, alice), BadRequestException);
  for (const idempotencyKey of ['', KEY_ONE.toUpperCase().replace('10000000', 'A0000000'), KEY_ONE.replace('-4000-', '-1000-'), KEY_ONE.replace('-8000-', '-7000-'), SECRET, 1, null]) await rejected(() => service.dryRun('huawei', { ...dryBody(), idempotencyKey }, alice), BadRequestException);
  for (const scenario of ['success', 'failure', 'send', true, null, undefined]) await rejected(() => service.dryRun('huawei', { ...dryBody(), scenario }, alice), BadRequestException);
  for (const revision of [0, -1, '1', 1.5, 2147483647, null]) await rejected(() => service.dryRun('huawei', { ...dryBody(), revision }, alice), BadRequestException);
  assert.deepEqual(calls, []);
});

test('audit cursor pagination stays owner-scoped with fixed public shape and rejects forged filters', async () => {
  const { service, state } = fixture();
  for (let index = 1; index <= 55; index++) state.logs.push({ id: index, organizer_id: alice.id, provider: 'huawei', operation: 'config_updated', status: 'saved_disabled', code: 'CONFIG_SAVED', config_revision: index, created_at: new Date(), idempotency_key: null, scenario: null, private_extra: SECRET });
  state.logs.push({ ...state.logs[0], id: 999, organizer_id: bob.id });
  const first = await service.logs({}, alice); assert.equal(first.items.length, 50); assert.equal(first.items[0].id, 55); assert.equal(first.nextBefore, 6);
  const next = await service.logs({ before: String(first.nextBefore) }, alice); assert.deepEqual(next.items.map(row => row.id), [5, 4, 3, 2, 1]); assert.equal(next.nextBefore, null);
  assert.ok(!JSON.stringify([first, next]).includes(SECRET));
  for (const input of [{ organizer_id: bob.id }, { provider: 'huawei' }, { before: 1 }, { before: '0' }, { before: '-1' }, { before: '1.5' }, { before: '01' }, { before: ['1'] }, { before: '2147483648' }]) await rejected(() => service.logs(input, alice), BadRequestException);
});

test('logs discard all payloads, including credential fields sent to a misrouted request', async () => {
  const saved: any[] = [];
  const logs = new SystemLogService({ create: (row: any) => row, save: async (row: any) => { saved.push(row); return row; } } as any);
  const fields = Object.fromEntries(['appKey', 'apiKey', 'authKey', 'privateKey', 'app_key', 'api_key', 'auth_key', 'private_key', 'credential', 'appSecret', 'password', 'token'].map(key => [key, SECRET]));
  await logs.createFromRequest({ method: 'PUT', originalUrl: '/open/v2/misrouted-fixture', headers: {}, query: fields, body: { nested: [fields], ordinary: 'visible-metadata' } } as any,
    { level: 'warn', type: 'api_error', message: 'fixture error', response_payload: { nested: fields } });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].request_payload, null);
  assert.equal(saved[0].response_payload, null);
  assert.ok(!JSON.stringify(saved).includes(SECRET));
  assert.equal(saved[0].query_payload, null);
});

async function httpFixture() {
  const f = fixture(), savedSystemLogs: any[] = [];
  const users = [alice, bob, admin, { id: 404, role: 0, status: 1, is_guest: 0 }, { id: 505, role: 2, status: 0, is_guest: 0 }, { id: 606, role: 2, status: 1, is_guest: 1 }, { id: 707, role: 0, status: 1, is_guest: 1 }].map(user => ({ ...user, username: `fixture_${user.id}` }));
  const userRepo = { manager: { findOne: async (_entity, { where }) => ({
    id: where.id, user: users.find(user => user.id === where.user_id),
  }) } };
  const jwt = new JwtService({ secret: 'fixture-only-jwt-signing-value'.repeat(2), signOptions: { ...JWT_SCOPE, expiresIn: '5m' } });
  const config = { get: (key: string) => key === 'JWT_SECRET' ? 'fixture-only-jwt-signing-value'.repeat(2) : key === 'PUSH_CONFIG_ENCRYPTION_KEY' ? TEST_KEY : undefined };
  @Global()
  @Module({ providers: [{ provide: DataSource, useValue: f.db }, { provide: ConfigService, useValue: config }, { provide: getRepositoryToken(User), useValue: userRepo }], exports: [DataSource, ConfigService, getRepositoryToken(User)] })
  class FixtureDependencies {}
  @Module({ imports: [FixtureDependencies, PushChannelModule], providers: [JwtStrategy] })
  class HttpTestModule {}
  const app = await NestFactory.create(HttpTestModule, { logger: false, rawBody: true, abortOnError: false });
  app.setGlobalPrefix('open/v2');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  const systemLogs = new SystemLogService({ create: (row: any) => row, save: async (row: any) => { savedSystemLogs.push(clone(row)); return row; } } as any);
  app.useGlobalFilters(new AllExceptionsFilter(systemLogs));
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector), systemLogs));
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const token = (id: number, extra: any = {}) => jwt.sign({ sub: id, jti: '00000000-0000-4000-8000-000000000001', identityVersion: JWT_IDENTITY_VERSION, ...extra });
  const request = async (method: string, path = '', body?: unknown, bearer: string | null = token(alice.id), raw = false) => {
    const response = await fetch(`${base}/open/v2/admin/${path.startsWith('push') || path.startsWith('PUSH') ? path : `push-channels${path}`}`, { method, headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : raw ? String(body) : JSON.stringify(body) });
    const text = await response.text(); let payload: any; try { payload = JSON.parse(text); } catch { payload = text; }
    return { status: response.status, body: payload, text, cacheControl: response.headers.get('cache-control') };
  };
  return { ...f, app, users, token, request, savedSystemLogs };
}

test('actual local Nest HTTP uses JWT strategy and guards, rejects stale/forged privileges, and isolates administrator ownership', async () => {
  const f = await httpFixture();
  try {
    for (const [token, expected] of [[null, 401], ['garbage', 401], [f.token(101, { identityVersion: 1 }), 401], [f.token(999), 401], [f.token(404, { role: 1 }), 403], [f.token(505), 401], [f.token(606), 401], [f.token(707), 403]] as const) {
      for (const [method, path, body] of [['GET', '', undefined], ['GET', '/logs', undefined], ['PUT', '/huawei', updateBody()], ['POST', '/huawei/dry-run', dryBody()]] as const) {
        const response = await f.request(method, path, body, token); assert.equal(response.status, expected, `${method} ${path}: ${response.text}`);
      }
    }
    for (const actor of [alice, bob, admin]) assert.equal((await f.request('GET', '', undefined, f.token(actor.id))).status, 200);
    const saved = await f.request('PUT', '/huawei', updateBody()); assert.equal(saved.status, 200, saved.text); assert.equal(saved.body.data.revision, 1); assert.equal(saved.cacheControl, 'no-store');
    const bobList = await f.request('GET', '', undefined, f.token(bob.id)); assert.equal(bobList.cacheControl, 'no-store'); assert.ok(bobList.body.data.configs.every((row: any) => row.revision === 0));
    assert.equal((await f.request('POST', '/huawei/dry-run', dryBody(), f.token(admin.id))).status, 404);
    assert.equal((await f.request('PUT', '/huawei', { ...updateBody(1), organizer_id: bob.id })).status, 400);
    f.users.find(user => user.id === alice.id)!.role = 0;
    assert.equal((await f.request('GET', '', undefined, f.token(alice.id, { role: 2 }))).status, 403);
    assert.deepEqual(f.savedSystemLogs, []);
  } finally { await f.app.close(); }
});

test('actual HTTP query parser supports empty and cursor log queries, rejects duplicate/unknown keys and preserves simulated replay', async () => {
  const f = await httpFixture();
  try {
    const empty = await f.request('GET', '/logs'); assert.equal(empty.status, 200, empty.text); assert.equal(empty.cacheControl, 'no-store'); assert.deepEqual(empty.body.data, { items: [], nextBefore: null });
    assert.equal((await f.request('PUT', '/huawei', updateBody())).status, 200);
    const first = await f.request('POST', '/huawei/dry-run', dryBody()); assert.equal(first.status, 201, first.text); assert.equal(first.cacheControl, 'no-store'); assert.equal(first.body.data.simulated, true);
    const replay = await f.request('POST', '/huawei/dry-run', dryBody()); assert.equal(replay.status, 201); assert.deepEqual(replay.body, first.body);
    const logs = await f.request('GET', '/logs?before=999'); assert.equal(logs.status, 200, logs.text); assert.equal(logs.body.data.items.length, 2);
    for (const query of ['?organizer_id=202', '?before=1&before=2', '?before[x]=1', '?before=0', '?before=2147483648', '?__proto__=x']) assert.equal((await f.request('GET', `/logs${query}`)).status, 400, query);
    assert.deepEqual(f.savedSystemLogs, []);
  } finally { await f.app.close(); }
});

test('actual HTTP redacts secrets from successful/invalid/malformed JSON/SQL failures and excludes all credential-route system logs', async () => {
  const f = await httpFixture(), consoleErrors: unknown[][] = [], originalError = console.error;
  console.error = (...args: unknown[]) => { consoleErrors.push(args); };
  try {
    const responses: any[] = [];
    responses.push(await f.request('PUT', '/huawei', updateBody()));
    responses.push(await f.request('PUT', '/huawei', { ...updateBody(1), secrets: { appSecret: '***' } }));
    responses.push(await f.request('PUT', '/huawei', { ...updateBody(1), secrets: { appSecret: SECRET }, injected: SECRET }));
    for (const path of ['/huawei', 'PUSH-CHANNELS/huawei/', 'push%2Dchannels/huawei']) {
      const response = await f.request('PUT', `${path}?secret=${SECRET}`, `{"secrets":{"appSecret":"${SECRET}"},`, undefined, true);
      assert.equal(response.status, 400, response.text); responses.push(response);
    }
    for (const at of ['channels.lockedRead', 'channels.save', 'logs.save']) {
      f.failNext(at, Object.assign(new Error(`SQL INSERT ${SECRET}`), { parameters: [SECRET], query: `insert ${SECRET}` }));
      const response = await f.request('PUT', '/huawei', updateBody(1)); assert.equal(response.status, 503, response.text); responses.push(response);
    }
    f.failNext('channels.find', Object.assign(new Error(`SQL SELECT ${SECRET}`), { parameters: [SECRET] }));
    responses.push(await f.request('GET'));
    assert.ok(responses.every(response => !response.text.includes(SECRET)));
    assert.ok(!JSON.stringify(consoleErrors).includes(SECRET)); assert.deepEqual(f.savedSystemLogs, []);
    assert.ok(!JSON.stringify(f.state.logs).includes(SECRET));
  } finally { console.error = originalError; await f.app.close(); }
});
