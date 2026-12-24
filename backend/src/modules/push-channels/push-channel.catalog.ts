import { BadRequestException } from '@nestjs/common';
export const PROVIDERS = ['apns_sandbox', 'apns_production', 'huawei', 'oppo', 'vivo', 'xiaomi', 'honor'] as const;
export type PushProvider = typeof PROVIDERS[number];
export interface ProviderCatalog { provider: PushProvider; label: string; platform: 'ios' | 'android'; fields: string[]; requiredFields: string[]; secretFields: string[]; requiredSecrets: string[] }
export const CATALOG: ProviderCatalog[] = PROVIDERS.map(provider => {
  const ios = provider.startsWith('apns_');
  const appKey = ['oppo', 'vivo', 'honor'].includes(provider);
  return { provider, label: ({apns_sandbox:'APNs 沙盒',apns_production:'APNs 生产',huawei:'华为',oppo:'OPPO',vivo:'vivo',xiaomi:'小米',honor:'荣耀'})[provider], platform: ios ? 'ios' : 'android',
    fields: ios ? ['teamId','keyId','bundleId'] : provider === 'vivo' ? ['appId','packageName','templateId','verificationTemplateId','verificationCodeKey'] : ['appId','packageName','channelId','marketingChannelId','category','marketingCategory',...(['oppo','xiaomi'].includes(provider)?['verificationChannelId']:[])],
    requiredFields: ios ? ['teamId','keyId','bundleId'] : ['appId','packageName', ...(provider === 'xiaomi' ? ['channelId'] : provider === 'oppo' ? ['channelId','category'] : provider === 'vivo' ? ['templateId'] : [])],
    secretFields: ios ? ['authKey'] : [...(appKey ? ['appKey'] : []),'appSecret'],
    requiredSecrets: ios ? ['authKey'] : [...(appKey ? ['appKey'] : []),'appSecret'] };
});
export function catalog(value: unknown): ProviderCatalog {
  const found = CATALOG.find(item => item.provider === value);
  if (!found) throw new BadRequestException('不支持的推送通道');
  return found;
}
export function exact(input: unknown, keys: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) || Object.keys(input).some(key => !keys.includes(key))) throw new BadRequestException('请求字段不正确');
  return input as Record<string, unknown>;
}
export function revision(input: unknown, allowZero = false): number {
  if (!Number.isSafeInteger(input) || Number(input) < (allowZero ? 0 : 1) || Number(input) > 2147483646) throw new BadRequestException('配置版本不正确');
  return Number(input);
}
export function parseFields(input: unknown, schema: ProviderCatalog): Record<string,string> {
  const raw = exact(input, schema.fields);
  const result: Record<string,string> = {};
  for (const key of schema.fields) {
    const value = raw[key] ?? '';
    // Metadata identifiers only. Never accept PEMs, arbitrary payloads or URLs here.
    if (typeof value !== 'string' || value.length > 128 || value === '.' || value === '..' || !/^[A-Za-z0-9._:-]*$/.test(value)) throw new BadRequestException('配置标识格式不正确');
    result[key] = value;
  }
  if (schema.platform === 'ios') {
    for (const key of ['teamId','keyId']) if (result[key] && !/^[A-Z0-9]{10}$/.test(result[key])) throw new BadRequestException('APNs Team ID 和 Key ID 应为10位大写字母或数字');
  }
  if (schema.provider === 'vivo' && result.appId && !/^\d+$/.test(result.appId)) throw new BadRequestException('vivo App ID 必须为数字');
  if (schema.provider === 'oppo' && result.category && !['ACCOUNT','DEVICE_REMINDER','ORDER','TODO'].includes(result.category)) throw new BadRequestException('OPPO 服务类别仅支持ACCOUNT/DEVICE_REMINDER/ORDER/TODO');
  if(schema.provider==='vivo' && result.verificationCodeKey && !/^keywords[1-9][0-9]{0,2}$/.test(result.verificationCodeKey))throw new BadRequestException('验证码模板变量名不正确');
  return result;
}
