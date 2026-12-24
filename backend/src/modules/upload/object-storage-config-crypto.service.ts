import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_CONTEXT = 'rd-open:object-storage-config:v1';

@Injectable()
export class ObjectStorageConfigCryptoService {
  private readonly key?: Buffer;

  constructor(config: ConfigService) {
    const secret = config.get<string>('OBJECT_STORAGE_CONFIG_ENCRYPTION_KEY')?.trim();
    if (!secret) return; // Local uploads and the catalog need no TOS credentials.
    if (Buffer.byteLength(secret) < 32 ||
        [config.get<string>('JWT_SECRET'), config.get<string>('PUSH_CONFIG_ENCRYPTION_KEY')].some(value => value?.trim() === secret)) {
      throw new Error('对象存储密钥需要使用独立生成的至少 32 字节随机值');
    }
    this.key = scryptSync(secret, KEY_CONTEXT, 32);
  }

  private requireKey() {
    if (!this.key) throw new ServiceUnavailableException('尚未配置对象存储加密密钥');
    return this.key;
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.requireKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, ciphertext]
      .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
      .join(':');
  }

  decrypt(payload: string): string {
    const [version, ivValue, tagValue, ciphertextValue] = payload.split(':');
    if (version !== VERSION || !ivValue || !tagValue || !ciphertextValue) {
      throw new Error('对象存储 Secret Access Key 密文格式无效');
    }
    try {
      const decipher = createDecipheriv(
        ALGORITHM,
        this.requireKey(),
        Buffer.from(ivValue, 'base64url'),
      );
      decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextValue, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error(
        '对象存储 Secret Access Key 解密失败，请检查加密密钥是否发生变化',
      );
    }
  }
}
