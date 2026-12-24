import { AndroidAdapterInput, PushOutcome, PushTransport, PushTransportError, jsonObject, outcome, validAppIdentifier, validBase, validHuaweiToken } from './push-adapter.types';
import { VendorAuth, VendorTokenCache, authCacheKey, validBearer } from './vendor-token-cache';

// Verified 2026-10-02: https://developer.honor.com/doc/guides/101104
// Push Client ID (appKey) and Push App ID (appId) are different configuration values.
// No Nest registration, device mutation, arbitrary navigation or retry capability.
export class HonorAdapter {
  private readonly auth: VendorTokenCache;
  constructor(private readonly transport: PushTransport, private readonly now: () => number = Date.now) {
    this.auth = new VendorTokenCache(now);
  }

  async send(input: AndroidAdapterInput<'honor'>): Promise<PushOutcome> {
    if (!validBase(input) || input.provider !== 'honor' || !validHuaweiToken(input.deviceToken)) return outcome('not_sent', 'HONOR_INPUT_INVALID');
    const c = input.credentials;
    if (!c || !validAppIdentifier(c.appId) || !validAppIdentifier(c.packageName) || !validAppIdentifier(c.appKey)
      || typeof c.appSecret !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(c.appSecret)
      || (c.channelId !== undefined && c.channelId !== '') || (c.category !== undefined && c.category !== '')) return outcome('not_sent', 'HONOR_CONFIG_INVALID');
    const timestamp = this.now();
    if (!Number.isSafeInteger(timestamp) || !/^\d{13}$/.test(String(timestamp))) return outcome('not_sent', 'HONOR_CLOCK_INVALID');
    const { appId, appKey: clientId, appSecret: clientSecret, packageName } = c;
    const deviceToken = input.deviceToken;
    const { title, body: content } = input.content;
    if (invalidUnicode(title) || invalidUnicode(content)) return outcome('not_sent', 'HONOR_INPUT_INVALID');
    // The current reference does not explicitly guarantee ttl=0 support. Omit it;
    // HONOR's documented default is one day. Do not claim no-offline retention.
    const body = JSON.stringify({ android: { notification: { title, body: content, clickAction: { type: 3 }, importance: 'NORMAL' } }, token: [deviceToken] });
    if (Buffer.byteLength(body, 'utf8') > 4096) return outcome('not_sent', 'HONOR_PAYLOAD_TOO_LARGE');
    const key = authCacheKey([input.organizerId, 'honor', input.configRevision, appId, packageName, clientId, clientSecret]);
    const auth = await this.auth.get(key, () => this.issueAuth(clientId, clientSecret));
    if (!('token' in auth)) return auth;
    const sendTimestamp = this.now();
    if (!Number.isSafeInteger(sendTimestamp) || !/^\d{13}$/.test(String(sendTimestamp))) return outcome('not_sent', 'HONOR_CLOCK_INVALID');
    try {
      const response = await this.transport.execute({ kind: 'honor_send', appId, accessToken: auth.token, timestamp: String(sendTimestamp), body });
      if (response.status >= 500) return uncertain();
      if (response.status >= 400 && response.status < 500) return outcome('provider_rejected', 'HONOR_HTTP_REJECTED');
      if (response.status !== 200 || typeof response.body !== 'string' || Buffer.byteLength(response.body, 'utf8') > 16384) return uncertain();
      const parsed = jsonObject(response.body);
      if (!parsed || !Number.isSafeInteger(parsed.code)) return uncertain();
      // Partial success cannot occur coherently for this adapter's single target.
      if (parsed.code === 80100000) return uncertain();
      if (parsed.code !== 200) {
        const reasons: Record<number, string> = { 400: 'HONOR_PAYLOAD_REJECTED', 403: 'HONOR_AUTH_REJECTED', 404: 'HONOR_APP_REJECTED',
          80100003: 'HONOR_PAYLOAD_REJECTED', 80300006: 'HONOR_TARGET_REJECTED', 80300007: 'HONOR_TOKEN_OR_APP_REJECTED',
          80300008: 'HONOR_PAYLOAD_REJECTED', 80300010: 'HONOR_TARGET_REJECTED', 80200020: 'HONOR_PAYLOAD_REJECTED',
          80200021: 'HONOR_RATE_LIMITED', 10001: 'HONOR_CLOCK_REJECTED', 10207: 'HONOR_CLOCK_REJECTED', 10300: 'HONOR_TARGET_REJECTED', 10205: 'HONOR_APP_REJECTED' };
        return reasons[parsed.code as number] ? outcome('provider_rejected', reasons[parsed.code as number]) : uncertain();
      }
      const data = parsed.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return uncertain();
      const result = data as Record<string, unknown>;
      if (typeof result.sendResult !== 'boolean') return uncertain();
      for (const name of ['failTokens', 'expireTokens']) {
        const list = result[name];
        if (list !== undefined && (!Array.isArray(list) || list.length > 1 || list.some(token => token !== deviceToken))) return uncertain();
      }
      if ((result.expireTokens as string[] | undefined)?.length) return outcome('provider_rejected', 'HONOR_TARGET_EXPIRED');
      if ((result.failTokens as string[] | undefined)?.length || !result.sendResult) return outcome('provider_rejected', 'HONOR_TARGET_REJECTED');
      return outcome('provider_accepted', 'HONOR_ACCEPTED');
    } catch (error) {
      if (error instanceof PushTransportError && error.kind === 'disabled') return outcome('not_sent', 'TRANSPORT_DISABLED');
      if (error instanceof PushTransportError && error.kind === 'invalid_request') return outcome('not_sent', 'HONOR_REQUEST_INVALID');
      return outcome('delivery_unknown', 'HONOR_TRANSPORT_UNCERTAIN');
    }
  }

  private async issueAuth(clientId: string, clientSecret: string): Promise<VendorAuth | PushOutcome> {
    const issuedAt = this.now();
    try {
      const response = await this.transport.execute({ kind: 'honor_auth', clientId, clientSecret });
      if (response.status !== 200 || typeof response.body !== 'string' || Buffer.byteLength(response.body, 'utf8') > 16384) return outcome('not_sent', 'HONOR_AUTH_UNAVAILABLE');
      const parsed = jsonObject(response.body), token = parsed?.access_token, ttl = parsed?.expires_in;
      if (!validBearer(token) || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || parsed?.token_type !== 'Bearer'
        || typeof ttl !== 'number' || !Number.isSafeInteger(ttl) || ttl <= 60 || ttl > 86400) return outcome('not_sent', 'HONOR_AUTH_RESPONSE_INVALID');
      // Start expiry at request time, cap locally at one hour and refresh 60s early.
      return { token, expiresAt: issuedAt + (Math.min(ttl, 3600) - 60) * 1000 };
    } catch (error) {
      if (error instanceof PushTransportError && error.kind === 'disabled') return outcome('not_sent', 'TRANSPORT_DISABLED');
      if (error instanceof PushTransportError && error.kind === 'invalid_request') return outcome('not_sent', 'HONOR_REQUEST_INVALID');
      return outcome('not_sent', 'HONOR_AUTH_UNAVAILABLE');
    }
  }
}

function uncertain(): PushOutcome { return outcome('delivery_unknown', 'HONOR_RESPONSE_UNCERTAIN'); }
function invalidUnicode(value: string): boolean { return Array.from(value).some(char => char.length === 1 && char.charCodeAt(0) >= 0xd800 && char.charCodeAt(0) <= 0xdfff); }
