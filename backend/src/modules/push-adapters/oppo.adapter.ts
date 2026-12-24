import { createHash } from 'node:crypto';
import { AndroidAdapterInput, PushOutcome, PushTransport, PushTransportError, jsonObject, outcome, validAppIdentifier, validBase } from './push-adapter.types';
import { VendorAuth, VendorTokenCache, authCacheKey, validBearer } from './vendor-token-cache';

// Verified 2026-10-02 against OPPO's current rendered documentation:
// /documentation/page/info?id=11234 (auth), 11235 (host/errors), 11236 (payload),
// 11238 (unicast), 13189 (classification), all on https://open.oppomobile.com.
// Domestic endpoint is api-push-cn.heytapmobi.com; auth_token belongs in form body.
const SERVICE_CATEGORIES = new Set(['ACCOUNT', 'DEVICE_REMINDER', 'ORDER', 'TODO']);
const INPUT_KEYS = ['provider', 'organizerId', 'configRevision', 'attemptId', 'deviceToken', 'content', 'credentials'];
const CREDENTIAL_KEYS = ['appId', 'packageName', 'appSecret', 'appKey', 'channelId', 'category'];
const REJECTION_CODES = new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 33, 40, 41, 42, 55, 59, 67, 69, 10000]);
const MAX_RESPONSE_BYTES = 16384;
const DAY_MS = 24 * 60 * 60 * 1000;
const REFRESH_SKEW_MS = 60000;

function strictObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => typeof key === 'string' && keys.includes(key));
}

function validText(value: string): boolean {
  // Current standard-style limit is 50 Unicode characters, including emoji.
  return Array.from(value).length <= 50 && Buffer.byteLength(value, 'utf8') <= 200
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

function millis(value: unknown): number {
  return (typeof value === 'number' || (typeof value === 'string' && /^\d{13}$/.test(value)))
    && Number.isSafeInteger(Number(value)) && /^\d{13}$/.test(String(value)) ? Number(value) : NaN;
}

/** Unmounted, single-device service alerts only. Credentials.appSecret is OPPO MasterSecret. */
export class OppoAdapter {
  private readonly auth: VendorTokenCache;
  constructor(private readonly transport: PushTransport, private readonly now: () => number = Date.now) {
    this.auth = new VendorTokenCache(now);
  }

  async send(input: AndroidAdapterInput<'oppo'>): Promise<PushOutcome> {
    if (!strictObject(input, INPUT_KEYS) || !validBase(input) || input.provider !== 'oppo'
      || !strictObject(input.content, ['title', 'body'])
      || typeof input.deviceToken !== 'string' || !/^[A-Za-z0-9_-]{1,2048}$/.test(input.deviceToken)) {
      return outcome('not_sent', 'OPPO_INPUT_INVALID');
    }
    const c = input.credentials;
    if (!strictObject(c, CREDENTIAL_KEYS) || !validAppIdentifier(c.appId) || !validAppIdentifier(c.appKey)
      || !validAppIdentifier(c.packageName) || !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(c.packageName)
      || typeof c.appSecret !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(c.appSecret)
      || !validAppIdentifier(c.channelId) || typeof c.category !== 'string' || !SERVICE_CATEGORIES.has(c.category)) {
      return outcome('not_sent', 'OPPO_SERVICE_CONFIG_INVALID');
    }
    if (!validText(input.content.title) || !validText(input.content.body)) return outcome('not_sent', 'OPPO_PAYLOAD_INVALID');

    // No caller object is spread into vendor data. No navigation, broadcasts, callbacks or marketing.
    const message = JSON.stringify({
      target_type: 2,
      target_value: input.deviceToken,
      verify_registration_id: true,
      notification: {
        app_message_id: input.attemptId,
        style: 1,
        title: input.content.title,
        content: input.content.body,
        click_action_type: 0,
        off_line: false,
        channel_id: c.channelId,
        category: c.category,
        notify_level: 1,
      },
    });
    // Defensive local UTF-8 cap, not a claimed vendor-wide message-size limit.
    if (Buffer.byteLength(message, 'utf8') > 8192) return outcome('not_sent', 'OPPO_PAYLOAD_TOO_LARGE');
    const key = authCacheKey([input.organizerId, 'oppo', input.configRevision,
      authCacheKey([c.appId, c.packageName, c.appKey, c.appSecret, c.channelId, c.category])]);
    // Capture primitives before the asynchronous cache issuer; caller mutation cannot poison a key.
    const appKey = c.appKey, masterSecret = c.appSecret;
    const auth = await this.auth.get(key, () => this.issueAuth(appKey, masterSecret));
    if (!('token' in auth)) return auth;

    try {
      const response = await this.transport.execute({ kind: 'oppo_send', authToken: auth.token, message });
      if (!response || !Number.isInteger(response.status) || response.status >= 500
        || typeof response.body !== 'string' || Buffer.byteLength(response.body, 'utf8') > MAX_RESPONSE_BYTES) {
        return outcome('delivery_unknown', 'OPPO_RESPONSE_UNCERTAIN');
      }
      const parsed = jsonObject(response.body);
      if (!parsed || !strictObject(parsed, ['code', 'message', 'data']) || typeof parsed.code !== 'number'
        || (parsed.message !== undefined && typeof parsed.message !== 'string')
        || !Number.isSafeInteger(parsed.code)) return outcome('delivery_unknown', 'OPPO_RESPONSE_UNCERTAIN');
      if (response.status === 200 && parsed.code === 0) {
        const data = parsed.data;
        // A bare code0 or batch/partial target result is not evidence of acceptance for this send.
        if (!strictObject(data, ['messageId']) || typeof data.messageId !== 'string'
          || !/^[A-Za-z0-9_-]{1,512}$/.test(data.messageId)) return outcome('delivery_unknown', 'OPPO_RESPONSE_UNCERTAIN');
        return outcome('provider_accepted', 'OPPO_ACCEPTED');
      }
      if ((response.status === 200 || (response.status >= 400 && response.status < 500))
        && REJECTION_CODES.has(parsed.code)) return outcome('provider_rejected', parsed.code === 10000
          ? 'OPPO_TARGET_REJECTED' : parsed.code === 11 ? 'OPPO_AUTH_REJECTED' : 'OPPO_REQUEST_REJECTED');
      // Code32 may mean an earlier send was accepted; internal errors/unknown codes remain ambiguous.
      return outcome('delivery_unknown', 'OPPO_RESPONSE_UNCERTAIN');
    } catch (error) {
      if (error instanceof PushTransportError && (error.kind === 'disabled' || error.kind === 'invalid_request')) {
        return outcome('not_sent', error.kind === 'disabled' ? 'TRANSPORT_DISABLED' : 'OPPO_REQUEST_INVALID');
      }
      return outcome('delivery_unknown', 'OPPO_TRANSPORT_UNCERTAIN');
    }
  }

  private async issueAuth(appKey: string, masterSecret: string): Promise<VendorAuth | PushOutcome> {
    const started = millis(this.now());
    if (!Number.isFinite(started)) return outcome('not_sent', 'OPPO_CLOCK_INVALID');
    const timestamp = String(started);
    const sign = createHash('sha256').update(appKey + timestamp + masterSecret, 'utf8').digest('hex');
    try {
      const response = await this.transport.execute({ kind: 'oppo_auth', appKey, timestamp, sign });
      if (!response || response.status !== 200 || typeof response.body !== 'string'
        || Buffer.byteLength(response.body, 'utf8') > MAX_RESPONSE_BYTES) return outcome('not_sent', 'OPPO_AUTH_UNAVAILABLE');
      const parsed = jsonObject(response.body);
      if (parsed && typeof parsed.code === 'number' && REJECTION_CODES.has(parsed.code)) return outcome('not_sent', 'OPPO_AUTH_REJECTED');
      const data = parsed?.data;
      if (!strictObject(parsed, ['code', 'message', 'data']) || parsed?.code !== 0
        || (parsed.message !== undefined && typeof parsed.message !== 'string')
        || !strictObject(data, ['auth_token', 'create_time']) || !validBearer(data.auth_token)) {
        return outcome('not_sent', 'OPPO_AUTH_RESPONSE_INVALID');
      }
      const created = millis(data.create_time), received = millis(this.now());
      if (!Number.isFinite(created) || !Number.isFinite(received) || created > received + REFRESH_SKEW_MS
        || received - created >= DAY_MS - REFRESH_SKEW_MS) return outcome('not_sent', 'OPPO_AUTH_RESPONSE_INVALID');
      // Vendor TTL is24h from create_time; local cache cap1h and60s skew never extend it.
      const expiresAt = Math.min(created + DAY_MS, started + 3600000) - REFRESH_SKEW_MS;
      if (expiresAt <= received) return outcome('not_sent', 'OPPO_AUTH_RESPONSE_INVALID');
      return { token: data.auth_token, expiresAt };
    } catch (error) {
      return outcome('not_sent', error instanceof PushTransportError && error.kind === 'disabled'
        ? 'TRANSPORT_DISABLED' : error instanceof PushTransportError && error.kind === 'invalid_request'
          ? 'OPPO_REQUEST_INVALID' : 'OPPO_AUTH_UNAVAILABLE');
    }
  }
}
