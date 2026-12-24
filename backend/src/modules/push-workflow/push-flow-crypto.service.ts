import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Device tokens and delivery snapshots never use JWT_SECRET or a development key. */
@Injectable()
export class PushFlowCrypto {
  constructor(private readonly config: ConfigService) {}
  private key(): Buffer {
    const raw = this.config.get<unknown>('PUSH_CONFIG_ENCRYPTION_KEY');
    if (typeof raw !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(raw)) throw this.unavailable();
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32 || key.toString('base64') !== raw) throw this.unavailable();
    return key;
  }
  private unavailable() { return new ServiceUnavailableException('推送安全存储暂不可用'); }
  private aad(owner: number, purpose: string, id: string) {
    if (!Number.isSafeInteger(owner) || owner < 1 || typeof purpose !== 'string' || !purpose || purpose.length > 128 || typeof id !== 'string' || !id || id.length > 128) throw this.unavailable();
    return Buffer.from(JSON.stringify(['push-flow', 'v1', owner, purpose, id]), 'utf8');
  }
  encrypt(value: Record<string, unknown>, owner: number, purpose: string, id: string): string {
    try {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw this.unavailable();
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key(), iv);
      cipher.setAAD(this.aad(owner, purpose, id));
      const bytes = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), bytes.toString('base64')].join('.');
    } catch { throw this.unavailable(); }
  }
  decrypt<T = Record<string, unknown>>(value: string | null, owner: number, purpose: string, id: string): T {
    try {
      if (typeof value !== 'string' || value.length > 131072) throw this.unavailable();
      const [version, iv, tag, payload, ...rest] = value.split('.');
      if (version !== 'v1' || rest.length || !payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) throw this.unavailable();
      const ivBytes = Buffer.from(iv, 'base64'), tagBytes = Buffer.from(tag, 'base64');
      if (ivBytes.length !== 12 || tagBytes.length !== 16) throw this.unavailable();
      const cipher = createDecipheriv('aes-256-gcm', this.key(), ivBytes);
      cipher.setAAD(this.aad(owner, purpose, id)); cipher.setAuthTag(tagBytes);
      const parsed = JSON.parse(Buffer.concat([cipher.update(Buffer.from(payload, 'base64')), cipher.final()]).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw this.unavailable();
      return parsed as T;
    } catch { throw this.unavailable(); }
  }
  digest(value: string): string {
    try {
      if (typeof value !== 'string') throw this.unavailable();
      return createHmac('sha256', this.key()).update('push-flow:hmac:v1\0').update(value, 'utf8').digest('hex');
    } catch { throw this.unavailable(); }
  }
  matches(value: string, digest: string | null): boolean {
    // Calculate even for a missing digest, so bad/missing storage keys always fail closed.
    const expected = Buffer.from(this.digest(value), 'hex');
    return typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest) && timingSafeEqual(expected, Buffer.from(digest, 'hex'));
  }
}

// Descriptive alias for callers that use the repository's service naming convention.
export { PushFlowCrypto as PushFlowCryptoService };
