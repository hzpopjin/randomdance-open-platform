import type { PushChannelConfig, PushChannelInput, PushProvider, PushProviderCatalog, PushMode } from '../types/push-channel';

export const pushProviderLabels: Record<PushProvider,string> = {
  apns_sandbox:'Apple APNs（沙盒）',apns_production:'Apple APNs（生产）',
  huawei:'华为推送',oppo:'OPPO 推送',vivo:'vivo 推送',xiaomi:'小米推送',honor:'荣耀推送',
};
export const pushFieldLabels: Record<string, string> = {
  teamId: '开发者团队 ID（Team ID）', keyId: '密钥 ID（Key ID）', bundleId: '应用标识（Bundle ID）',
  appId: '应用 ID（App ID）', packageName: '应用包名', channelId: '通知渠道 ID',
  marketingChannelId: '营销通知渠道 ID', category: '通知分类', marketingCategory: '营销通知分类',
  verificationChannelId: '设备验证专用渠道 ID', verificationTemplateId: '已审核设备验证模板 ID', verificationCodeKey: '验证模板验证码变量名',
  templateId: '已审核服务消息模板 ID', appKey: '应用密钥（App Key）', appSecret: '应用密钥（App Secret）', authKey: 'APNs 私钥（.p8）',
};
export const pushProviderHelp: Record<PushProvider, string> = {
  apns_sandbox: '用于 iOS 开发调试环境。填写 Apple 开发者团队、密钥和应用标识；沙盒与生产配置分别保存。环境名称不代表此处会连接 APNs。',
  apns_production: '用于 iOS 生产环境的配置预留。核对 Bundle ID、Team ID 与 Key ID；此处仍仅本地模拟，不会连接生产 APNs。',
  huawei: '填写华为应用 OAuth client_id 和 client_secret、包名。channelId 仅为平台相关显示配置，不能证明服务/营销资格；中国数据处理地区的自定义渠道有厂商限制。',
  oppo: '填写 OPPO App ID、包名、App Key、Master Secret，以及已获准的服务渠道和类别 ACCOUNT/DEVICE_REMINDER/ORDER/TODO；服务模式也须符合厂家资格；设备验证须另填 verificationChannelId，不回退活动服务渠道。',
  vivo: '填写 vivo 应用的数字 App ID、包名、OAuth Client ID / Client Secret 与已审核的服务消息模板 ID。模板变量需在发送集成中显式提供；设备验证须另填 verificationTemplateId 与 verificationCodeKey；本页保存与模拟不会调用厂商。',
  xiaomi: '填写小米应用的 App ID、包名和 App Secret；本地模拟要求服务通知 channelId。营销须预留独立 marketingChannelId，不能回退服务渠道。设备验证须独立 verificationChannelId；分类字段现有 Apps 不使用。',
  honor: '填写荣耀应用的 App ID（发送端点标识）、包名、Push Client ID（appKey）和 App Secret（client_secret）。渠道/分类字段仅预留，现有 Apps 适配器不使用；与华为独立保存。',
};

export function pushFieldLabel(provider: PushProvider, name: string): string {
  if (provider === 'oppo' && name === 'appSecret') return 'MasterSecret（服务端密钥）';
  if (provider === 'huawei' && name === 'appId') return 'OAuth Client ID（appId）';
  if (provider === 'vivo' && name === 'appKey') return 'OAuth Client ID（appKey）';
  if (provider === 'vivo' && name === 'appSecret') return 'OAuth Client Secret（appSecret）';
  if (provider === 'honor' && name === 'appKey') return 'Push Client ID（appKey）';
  return pushFieldLabels[name] || name;
}
export function pushFieldHelp(catalog: PushProviderCatalog, name: string): string {
  if (name === 'verificationChannelId') return '设备所有权验证专用渠道，须符合厂商验证码/账户服务资格，不回退到普通活动服务渠道';
  if (name === 'verificationTemplateId') return '仅用于设备验证，须预先在 vivo 审核通过；缺少时不能发送验证消息';
  if (name === 'verificationCodeKey') return '已审核验证模板中的验证码变量键，须显式配置，不自动猜测';
  const required = catalog.requiredFields.includes(name) ? '本地模拟模式必填' : '可选';
  if ((['huawei', 'xiaomi', 'honor'].includes(catalog.provider) && ['category', 'marketingCategory'].includes(name))
    || (['vivo', 'honor'].includes(catalog.provider) && ['channelId', 'marketingChannelId'].includes(name))) return '仅预留，现有 Apps 适配器不使用';
  if (catalog.provider === 'xiaomi' && name === 'channelId') return '本地模拟必填；服务通知专用渠道';
  if (catalog.provider === 'xiaomi' && name === 'marketingChannelId') return '预留独立营销渠道，不得回退服务渠道';
  if (catalog.provider === 'vivo' && name === 'templateId') return '需在 vivo 控制台审核通过；发送集成时显式传入模板变量，不自动映射标题正文';
  if (catalog.provider === 'oppo' && name === 'category') return '本地模拟必填：ACCOUNT/DEVICE_REMINDER/ORDER/TODO，需有相应厂家服务资格';
  return required;
}

const publicFields = new Set(['teamId', 'keyId', 'bundleId', 'appId', 'packageName', 'channelId', 'marketingChannelId', 'category', 'marketingCategory','templateId','verificationChannelId','verificationTemplateId','verificationCodeKey']);
const secretFields = new Set(['authKey', 'appKey', 'appSecret']);
export function channelFieldNames(catalog: PushProviderCatalog) {
  return catalog.fields.filter(name => publicFields.has(name));
}
export function channelSecretNames(catalog: PushProviderCatalog) {
  return catalog.secretFields.filter(name => secretFields.has(name));
}
export interface PushChannelFormValues {
  mode: PushMode;
  fields?: Record<string, string>;
  secrets?: Record<string, string>;
  clearSecrets?: Record<string, boolean>;
}
// Only public, allowlisted fields enter initial values. Credentials are always blank.
export function channelInitialValues(catalog: PushProviderCatalog, config: PushChannelConfig): PushChannelFormValues {
  return { mode: config.mode, fields: Object.fromEntries(channelFieldNames(catalog).map(name => [name, config.fields[name] || ''])) };
}
export function buildPushChannelInput(catalog: PushProviderCatalog, config: PushChannelConfig, values: PushChannelFormValues): PushChannelInput {
  const fields = Object.fromEntries(channelFieldNames(catalog).map(name => [name, (values.fields?.[name] || '').trim()]));
  const secrets: Record<string, string | null> = {};
  for (const name of channelSecretNames(catalog)) {
    const value = values.secrets?.[name];
    if (values.clearSecrets?.[name]) secrets[name] = null;
    else if (typeof value === 'string' && value.trim()) secrets[name] = value;
  }
  return { revision: config.revision, mode: values.mode, fields, ...(Object.keys(secrets).length ? { secrets } : {}) };
}
export function validatePushChannelInput(catalog: PushProviderCatalog, config: PushChannelConfig, input: PushChannelInput): string | undefined {
  if (!['disabled', 'dry_run', 'live'].includes(input.mode)) return '请选择有效运行模式';
  if (input.mode === 'live' && !config.live_send_available) return '真实发送未由服务端开放';
  if (input.mode === 'disabled') return;
  for (const name of catalog.requiredFields) {
    if (!input.fields[name]?.trim()) return `本地模拟模式需要填写${pushFieldLabel(catalog.provider, name)}`;
  }
  for (const name of catalog.requiredSecrets) {
    const replacement = input.secrets?.[name];
    if (replacement === null || (!replacement && !config.hasSecrets[name])) return `本地模拟模式需要配置${pushFieldLabel(catalog.provider, name)}`;
  }
}
export function createPushRequestGate() {
  let generation = 0;
  return { next: () => ++generation, invalidate: () => { ++generation; }, current: (ticket: number) => ticket === generation };
}
// Never surface raw backend messages: an upstream validation error could echo a credential.
export const pushRequestError = '操作未完成，请核对登录状态、配置版本或网络连接后重试';
