import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { ObjectStorageConfigCryptoService } from './object-storage-config-crypto.service';
import { ObjectStorageConfigService } from './object-storage-config.service';

test('local mode works with no storage key, and storage credentials require independent key material', () => {
  const jwt = randomBytes(32).toString('base64');
  const storage = randomBytes(32).toString('base64');
  const service = (key: string, token: string = jwt) => new ObjectStorageConfigCryptoService({
    get: (name: string) => ({ OBJECT_STORAGE_CONFIG_ENCRYPTION_KEY: key, JWT_SECRET: token })[name],
  } as any);
  assert.throws(() => service('').encrypt('sample'), ServiceUnavailableException);
  assert.throws(() => service('short'));
  assert.throws(() => service(jwt));
  const ciphertext = service(storage).encrypt('sample');
  assert.equal(service(storage, randomBytes(32).toString('base64')).decrypt(ciphertext), 'sample');
});

test('only configured TOS service hosts can receive storage requests', async () => {
  const config = new ObjectStorageConfigService({
    find: async () => [], create: data => data, save: async data => data,
  } as any, {} as any);
  const input = { enabled: false, region: 'cn-beijing', accessKeyId: '', bucket: '', keyPrefix: '', endpoint: 'tos-cn-beijing.volces.com' };
  await config.updateConfig(input);
  for (const endpoint of ['example.org', 'http://tos-cn-beijing.volces.com', 'tos-cn-beijing.volces.com.example.org']) {
    await assert.rejects(config.updateConfig({ ...input, endpoint }), /TOS/);
  }
  for (const publicBaseUrl of ['http://example.org', 'https://example.org/?id=1', 'https://user@example.org']) {
    await assert.rejects(config.updateConfig({ ...input, publicBaseUrl }), /HTTPS/);
  }
});
