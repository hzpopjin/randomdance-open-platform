import { AndroidAdapterInput, PushOutcome, PushTransport, PushTransportError, jsonObject, outcome, validAppIdentifier, validBase, validHuaweiToken } from './push-adapter.types';
import { VendorAuth, VendorTokenCache, authCacheKey, validBearer } from './vendor-token-cache';

// Current service-template protocol, verified 2026-10-02:
// https://dev.vivo.com.cn/documentCenter/doc/974 (host + 4096-byte limit)
// https://dev.vivo.com.cn/documentCenter/doc/975 (OAuth, not legacy MD5 auth)
// https://dev.vivo.com.cn/documentCenter/doc/979 (message-type 4)
// https://dev.vivo.com.cn/documentCenter/doc/1106 (approved templates)
// Legacy service enforcement for historical apps starts 2027-04-01. We do not
// relabel service alerts as IM/marketing, or invent title/body-to-keyword mapping.
export class VivoAdapter {
  private readonly auth: VendorTokenCache;
  constructor(private readonly transport: PushTransport, private readonly now: () => number = Date.now) {
    this.auth = new VendorTokenCache(now);
  }

  async send(input: AndroidAdapterInput<'vivo'>): Promise<PushOutcome> {
    if (!validBase(input) || input.provider !== 'vivo' || !validHuaweiToken(input.deviceToken)) return outcome('not_sent', 'VIVO_INPUT_INVALID');
    const c = input.credentials;
    if (!c || typeof c.appId !== 'string' || !/^[1-9][0-9]{0,15}$/.test(c.appId) || !Number.isSafeInteger(Number(c.appId))
      || !validAppIdentifier(c.packageName) || !validAppIdentifier(c.appKey)
      || typeof c.appSecret !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(c.appSecret)
      || (c.category !== undefined && c.category !== '') || (c.channelId !== undefined && c.channelId !== '')) return outcome('not_sent', 'VIVO_CONFIG_INVALID');
    const template = input.vivoTemplate;
    if (!validAppIdentifier(c.templateId) || !template) return outcome('not_sent', 'VIVO_TEMPLATE_REQUIRED');
    if (template.templateId !== c.templateId || !validParameters(template.templateParams)) return outcome('not_sent', 'VIVO_TEMPLATE_INVALID');
    const issuedAt = this.now();
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) return outcome('not_sent', 'VIVO_CLOCK_INVALID');
    // Copy every allowed value before any await, including the configured template
    // identity. Caller-owned mutable input cannot replace the approved request.
    const { appId, appKey: clientId, appSecret: clientSecret, packageName, templateId } = c;
    const templateParams: Record<string, string> = {};
    for (const key of Object.keys(template.templateParams).sort()) templateParams[key] = template.templateParams[key];
    const body = JSON.stringify({ message: { templateNotification: { templateId, templateParams, clickAction: { type: 0 } } },
      // ttl's table maximum is 30s (the example disagrees). Use that bound. The
      // documented sendOnline=true discards offline messages and disables TTL.
      options: { ttl: 30, sendOnline: true, appMessageId: input.attemptId }, target: { token: [input.deviceToken] } });
    if (Buffer.byteLength(body, 'utf8') > 4096) return outcome('not_sent', 'VIVO_PAYLOAD_TOO_LARGE');
    const key = authCacheKey([input.organizerId, 'vivo-template', input.configRevision, appId, packageName, clientId, clientSecret, templateId]);
    const auth = await this.auth.get(key, () => this.issueAuth(clientId, clientSecret));
    if (!('token' in auth)) return auth;
    try {
      const response = await this.transport.execute({ kind: 'vivo_template_send', appId, accessToken: auth.token, body });
      // A deduplication conflict can mean an earlier accepted request. Never infer
      // failure or retry based on it, and never export vendor response identifiers.
      if (response.status === 409 || response.status >= 500) return uncertain();
      const rejectionCodes: Record<number, string> = { 400: 'VIVO_PAYLOAD_REJECTED', 401: 'VIVO_AUTH_REJECTED', 404: 'VIVO_APP_OR_TEMPLATE_REJECTED',
        405: 'VIVO_METHOD_REJECTED', 413: 'VIVO_PAYLOAD_REJECTED', 415: 'VIVO_PAYLOAD_REJECTED', 422: 'VIVO_BUSINESS_REJECTED', 429: 'VIVO_RATE_LIMITED' };
      if (rejectionCodes[response.status]) return outcome('provider_rejected', rejectionCodes[response.status]);
      if (response.status !== 200 || typeof response.body !== 'string' || Buffer.byteLength(response.body, 'utf8') > 16384) return uncertain();
      const parsed = jsonObject(response.body), message = parsed?.message;
      // This API has no legacy result=0 or per-token partial-success contract.
      // Unknown/contradictory fields stay ambiguous instead of being discarded.
      if (!parsed || Object.keys(parsed).some(key => key !== 'message') || !message || typeof message !== 'object' || Array.isArray(message)) return uncertain();
      const result = message as Record<string, unknown>;
      if (Object.keys(result).some(key => key !== 'name') || typeof result.name !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(result.name)) return uncertain();
      return outcome('provider_accepted', 'VIVO_ACCEPTED');
    } catch (error) {
      if (error instanceof PushTransportError && error.kind === 'disabled') return outcome('not_sent', 'TRANSPORT_DISABLED');
      if (error instanceof PushTransportError && error.kind === 'invalid_request') return outcome('not_sent', 'VIVO_REQUEST_INVALID');
      return outcome('delivery_unknown', 'VIVO_TRANSPORT_UNCERTAIN');
    }
  }

  private async issueAuth(clientId: string, clientSecret: string): Promise<VendorAuth | PushOutcome> {
    const issuedAt = this.now();
    try {
      const response = await this.transport.execute({ kind: 'vivo_oauth', clientId, clientSecret });
      if (response.status !== 200 || typeof response.body !== 'string' || Buffer.byteLength(response.body, 'utf8') > 16384) return outcome('not_sent', 'VIVO_AUTH_UNAVAILABLE');
      const parsed = jsonObject(response.body), token = parsed?.accessToken, ttl = parsed?.expiresIn;
      if (!validBearer(token) || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || typeof parsed?.tokenType !== 'string' || !/^Bearer *$/.test(parsed.tokenType)
        || typeof ttl !== 'number' || !Number.isSafeInteger(ttl) || ttl <= 60 || ttl > 86400) return outcome('not_sent', 'VIVO_AUTH_RESPONSE_INVALID');
      return { token, expiresAt: issuedAt + (Math.min(ttl, 3600) - 60) * 1000 };
    } catch (error) {
      if (error instanceof PushTransportError && error.kind === 'disabled') return outcome('not_sent', 'TRANSPORT_DISABLED');
      if (error instanceof PushTransportError && error.kind === 'invalid_request') return outcome('not_sent', 'VIVO_REQUEST_INVALID');
      return outcome('not_sent', 'VIVO_AUTH_UNAVAILABLE');
    }
  }
}

function uncertain(): PushOutcome { return outcome('delivery_unknown', 'VIVO_RESPONSE_UNCERTAIN'); }
function validParameters(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  // Defensive local bounds, not undocumented assertions about vendor limits.
  return entries.length <= 32 && entries.every(([key, entry]) => /^keywords[1-9][0-9]{0,2}$/.test(key)
    && typeof entry === 'string' && entry.trim().length > 0 && Buffer.byteLength(entry, 'utf8') <= 1024
    && !Array.from(entry).some(char => char.length === 1 && char.charCodeAt(0) >= 0xd800 && char.charCodeAt(0) <= 0xdfff));
}
