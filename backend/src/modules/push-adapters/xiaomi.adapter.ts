import { AndroidAdapterInput, PushOutcome, PushTransport, PushTransportError, jsonObject, outcome, validAppIdentifier, validBase } from './push-adapter.types';

// Verified official references2026-10-02 at https://dev.mi.com/xiaomihyperos/documentation/detail
// ?pId=1559 (HTTP/forms),1558 (limits),1560 (errors),2321 (2026 service-channel policy).
const INPUT_KEYS = ['provider', 'organizerId', 'configRevision', 'attemptId', 'deviceToken', 'content', 'credentials'];
const CREDENTIAL_KEYS = ['appId', 'packageName', 'appSecret', 'appKey', 'channelId', 'category'];
const REJECTION_CODES = new Set([10008, 10012, 10016, 10017, 10027, 10031, 10034, 10036, 10037, 10041,
  21301, 21302, 21303, 21305, 22000, 22006, 22007, 22022, 27001, 65009, 65011, 65014, 65015,
  66007, 66008, 66108, 66109, 70011, 70012, 200001, 200002]);

function strictObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => typeof key === 'string' && keys.includes(key));
}

function validText(value: string, maxCharacters: number): boolean {
  return Array.from(value).length <= maxCharacters && Buffer.byteLength(value, 'utf8') <= maxCharacters * 4
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

/** Unmounted, single registration ID only; caller must supply a vendor-approved service channel. */
export class XiaomiAdapter {
  constructor(private readonly transport: PushTransport, private readonly now: () => number = Date.now) {}

  async send(input: AndroidAdapterInput<'xiaomi'>): Promise<PushOutcome> {
    if (!strictObject(input, INPUT_KEYS) || !validBase(input) || input.provider !== 'xiaomi'
      || !strictObject(input.content, ['title', 'body']) || typeof input.deviceToken !== 'string'
      || !/^[A-Za-z0-9._:~-]{1,2048}$/.test(input.deviceToken)) return outcome('not_sent', 'XIAOMI_INPUT_INVALID');
    const c = input.credentials;
    if (!strictObject(c, CREDENTIAL_KEYS) || !validAppIdentifier(c.appId)
      || !validAppIdentifier(c.packageName) || !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(c.packageName)
      || typeof c.appSecret !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(c.appSecret)
      || !validAppIdentifier(c.channelId) || (c.category !== undefined && c.category !== '')
      || (c.appKey !== undefined && c.appKey !== '' && !validAppIdentifier(c.appKey))) {
      return outcome('not_sent', 'XIAOMI_SERVICE_CONFIG_INVALID');
    }
    // Official limits are strictly less than50/128 characters. Never silently truncate.
    if (!validText(input.content.title, 49) || !validText(input.content.body, 127)) return outcome('not_sent', 'XIAOMI_PAYLOAD_INVALID');
    const fields: Record<string, string> = {
      registration_id: input.deviceToken,
      restricted_package_name: c.packageName,
      title: input.content.title,
      description: input.content.body,
      payload: '{}',
      'extra.channel_id': c.channelId,
      'extra.notify_effect': '1',
      // Documented online-only semantics avoid guessing a zero TTL meaning.
      'extra.only_send_once': '1',
    };
    const extra = JSON.stringify({ channel_id: c.channelId, notify_effect: '1', only_send_once: '1' });
    if (Buffer.byteLength(fields.payload, 'utf8') >= 4096 || Buffer.byteLength(extra, 'utf8') >= 2048
      || Buffer.byteLength(new URLSearchParams(fields).toString(), 'utf8') > 8192) {
      return outcome('not_sent', 'XIAOMI_PAYLOAD_TOO_LARGE');
    }
    try {
      const response = await this.transport.execute({ kind: 'xiaomi_send', appSecret: c.appSecret, fields });
      if (!response || !Number.isInteger(response.status) || response.status >= 500 || typeof response.body !== 'string'
        || Buffer.byteLength(response.body, 'utf8') > 16384) return outcome('delivery_unknown', 'XIAOMI_RESPONSE_UNCERTAIN');
      const parsed = jsonObject(response.body);
      if (!parsed || !strictObject(parsed, ['result', 'code', 'description', 'data', 'info', 'reason', 'trace_id'])
        || typeof parsed.code !== 'number' || !Number.isSafeInteger(parsed.code)
        || ['description', 'info', 'reason', 'trace_id'].some(key => parsed[key] !== undefined && typeof parsed[key] !== 'string')) {
        return outcome('delivery_unknown', 'XIAOMI_RESPONSE_UNCERTAIN');
      }
      if (response.status === 200 && parsed.code === 0 && parsed.result === 'ok') {
        // Docs describe both object data and a JSON-encoded data string; accept only the id shape.
        const data = typeof parsed.data === 'string' ? jsonObject(parsed.data) : parsed.data;
        if (!strictObject(data, ['id']) || typeof data.id !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(data.id)) {
          return outcome('delivery_unknown', 'XIAOMI_RESPONSE_UNCERTAIN');
        }
        return outcome('provider_accepted', 'XIAOMI_ACCEPTED');
      }
      if ((response.status === 200 || (response.status >= 400 && response.status < 500))
        && parsed.result === 'error' && REJECTION_CODES.has(parsed.code)) {
        return outcome('provider_rejected', parsed.code === 66007 ? 'XIAOMI_TARGET_REJECTED'
          : parsed.code === 27001 ? 'XIAOMI_CHANNEL_REJECTED' : 'XIAOMI_REQUEST_REJECTED');
      }
      // Internal/remote failures, inconsistent envelopes and unknown codes are not safe to retry.
      return outcome('delivery_unknown', 'XIAOMI_RESPONSE_UNCERTAIN');
    } catch (error) {
      if (error instanceof PushTransportError && (error.kind === 'disabled' || error.kind === 'invalid_request')) {
        return outcome('not_sent', error.kind === 'disabled' ? 'TRANSPORT_DISABLED' : 'XIAOMI_REQUEST_INVALID');
      }
      return outcome('delivery_unknown', 'XIAOMI_TRANSPORT_UNCERTAIN');
    }
  }
}
