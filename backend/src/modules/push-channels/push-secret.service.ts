import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createPrivateKey, randomBytes } from 'node:crypto';
import { ProviderCatalog, exact } from './push-channel.catalog';
@Injectable()
export class PushSecretService {
  constructor(private readonly config: ConfigService) {}
  private key() {
    const raw = this.config.get<string>('PUSH_CONFIG_ENCRYPTION_KEY') || '';
    if (!/^[A-Za-z0-9+/]{43}=$/.test(raw)) throw new ServiceUnavailableException('推送配置安全存储尚未就绪');
    const key = Buffer.from(raw,'base64');
    if (key.length !== 32) throw new ServiceUnavailableException('推送配置安全存储尚未就绪');
    return key;
  }
  encrypt(value: Record<string,string>, owner: number, provider: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm',this.key(),iv);
    cipher.setAAD(Buffer.from(`push-config:v1:${owner}:${provider}`));
    const bytes = Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
    return ['v1',iv.toString('base64'),cipher.getAuthTag().toString('base64'),bytes.toString('base64')].join('.');
  }
  decrypt(value: string | null, owner: number, provider: string): Record<string,string> {
    if (!value) return {};
    try {
      const [version,iv,tag,payload,...extra] = value.split('.');
      if (version !== 'v1' || extra.length || !payload) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm',this.key(),Buffer.from(iv,'base64'));
      decipher.setAAD(Buffer.from(`push-config:v1:${owner}:${provider}`));
      decipher.setAuthTag(Buffer.from(tag,'base64'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(payload,'base64')),decipher.final()]).toString('utf8'));
    } catch { throw new ServiceUnavailableException('推送配置安全存储不可用'); }
  }
  merge(input: unknown, existing: Record<string,string>, schema: ProviderCatalog) {
    const raw = input === undefined ? {} : exact(input,schema.secretFields);
    const next = {...existing};
    for (const [key,value] of Object.entries(raw)) {
      if (value === null) { delete next[key]; continue; }
      if (typeof value !== 'string' || !value.trim() || value.length > 16384 || /^(\*+|•+)$/.test(value.trim())) throw new BadRequestException('密钥必须为非空值；删除请使用null');
      if (key === 'authKey') {
        try {
          const parsed = createPrivateKey(value);
          if (!value.trim().startsWith('-----BEGIN PRIVATE KEY-----') || parsed.asymmetricKeyType !== 'ec' || parsed.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
        } catch { throw new BadRequestException('APNs 密钥必须为有效的P-256 PKCS#8私钥'); }
      } else if (/\s/.test(value) || value.length > 4096) throw new BadRequestException('厂商密钥格式不正确');
      next[key] = value;
    }
    return next;
  }
}
