import { createHash, createPrivateKey, createPublicKey, KeyObject, sign } from 'node:crypto';
import {
  ApnsAdapterInput, PushOutcome, PushTransport, PushTransportError, PushTransportResponse,
  jsonObject, outcome, validApnsToken, validBase,
} from './push-adapter.types';

const TOKEN_LIFETIME_MS = 30 * 60 * 1000;
const MAX_CACHED_TOKENS = 128;
const MAX_PAYLOAD_BYTES = 4096;
const MAX_RESPONSE_BYTES = 16 * 1024;
const APPLE_IDENTIFIER = /^[A-Z0-9]{10}$/;
const BUNDLE_IDENTIFIER = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/;

interface CachedToken { token: string; createdAt: number }

// Only documented status/reason pairs are interpreted. Never return provider text.
const REJECTIONS = new Map<string, string>([
  ['400:BadCollapseId', 'APNS_INVALID_REQUEST'], ['400:BadDeviceToken', 'APNS_BAD_DEVICE_TOKEN'],
  ['400:BadExpirationDate', 'APNS_INVALID_REQUEST'], ['400:BadMessageId', 'APNS_INVALID_REQUEST'],
  ['400:BadPriority', 'APNS_INVALID_REQUEST'], ['400:BadTopic', 'APNS_INVALID_TOPIC'],
  ['400:DeviceTokenNotForTopic', 'APNS_TOKEN_TOPIC_MISMATCH'], ['400:DuplicateHeaders', 'APNS_INVALID_REQUEST'],
  ['400:IdleTimeout', 'APNS_REQUEST_TIMEOUT'], ['400:InvalidPushType', 'APNS_INVALID_REQUEST'],
  ['400:MissingDeviceToken', 'APNS_INVALID_REQUEST'], ['400:MissingTopic', 'APNS_INVALID_TOPIC'],
  ['400:PayloadEmpty', 'APNS_INVALID_PAYLOAD'], ['400:TopicDisallowed', 'APNS_TOPIC_DISALLOWED'],
  ['403:BadCertificate', 'APNS_AUTH_REJECTED'], ['403:BadCertificateEnvironment', 'APNS_AUTH_REJECTED'],
  ['403:ExpiredProviderToken', 'APNS_AUTH_EXPIRED'], ['403:Forbidden', 'APNS_AUTH_REJECTED'],
  ['403:InvalidProviderToken', 'APNS_AUTH_REJECTED'], ['403:MissingProviderToken', 'APNS_AUTH_REJECTED'],
  ['403:UnrelatedKeyIdInToken', 'APNS_AUTH_REJECTED'], ['403:BadEnvironmentKeyIdInToken', 'APNS_AUTH_REJECTED'],
  ['404:BadPath', 'APNS_INVALID_REQUEST'], ['405:MethodNotAllowed', 'APNS_INVALID_REQUEST'],
  ['410:ExpiredToken', 'APNS_TOKEN_EXPIRED'], ['410:Unregistered', 'APNS_TOKEN_UNREGISTERED'],
  ['413:PayloadTooLarge', 'APNS_PAYLOAD_TOO_LARGE'],
  ['429:TooManyProviderTokenUpdates', 'APNS_AUTH_RATE_LIMITED'], ['429:TooManyRequests', 'APNS_RATE_LIMITED'],
]);

/**
 * Unmounted integration reference. The caller must supply its own authorization,
 * consent and attempt controls. Acceptance by APNs does not mean device delivery.
 * Transport owns fixed endpoints, TLS/HTTP2, headers and bounded network I/O.
 * No retries, device mutations, logs, environment lookups or network clients here.
 * Protocol references: Apple UserNotifications documentation, particularly
 * sending-notification-requests-to-apns, establishing-a-token-based-connection-to-apns,
 * and handling-notification-responses-from-apns.
 */
export class ApnsAdapter {
  private readonly tokens = new Map<string, CachedToken>();

  constructor(private readonly transport: PushTransport, private readonly now: () => number = Date.now) {}

  async send(input: ApnsAdapterInput): Promise<PushOutcome> {
    if (!validBase(input) || (input.provider !== 'apns_sandbox' && input.provider !== 'apns_production')
      || !validApnsToken(input.deviceToken)) return outcome('not_sent', 'APNS_INVALID_INPUT');

    const credentials = input.credentials;
    if (!credentials || typeof credentials.teamId !== 'string' || !APPLE_IDENTIFIER.test(credentials.teamId)
      || typeof credentials.keyId !== 'string' || !APPLE_IDENTIFIER.test(credentials.keyId)
      || typeof credentials.bundleId !== 'string' || credentials.bundleId.length > 128
      || !BUNDLE_IDENTIFIER.test(credentials.bundleId)
      || typeof credentials.authKey !== 'string' || credentials.authKey.length === 0 || credentials.authKey.length > 16384) {
      return outcome('not_sent', 'APNS_INVALID_CREDENTIALS');
    }

    // Build an allowlisted payload rather than serializing caller-provided objects.
    const body = JSON.stringify({ aps: { alert: { title: input.content.title, body: input.content.body } } });
    if (Buffer.byteLength(body, 'utf8') > MAX_PAYLOAD_BYTES) return outcome('not_sent', 'APNS_PAYLOAD_TOO_LARGE');

    const environment = input.provider === 'apns_sandbox' ? 'sandbox' : 'production';
    let authorization: string;
    try {
      const privateKey = createPrivateKey(credentials.authKey);
      if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ec'
        || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
        return outcome('not_sent', 'APNS_INVALID_CREDENTIALS');
      }
      const fingerprint = createHash('sha256').update(createPublicKey(privateKey).export({ type: 'spki', format: 'der' })).digest('hex');
      // Scope reuse to the owner and full effective configuration; key material
      // fingerprint prevents a same-ID key rotation from reusing an old signature.
      const cacheKey = JSON.stringify([input.organizerId, input.provider, environment, input.configRevision,
        credentials.teamId, credentials.keyId, credentials.bundleId, fingerprint]);
      authorization = this.authorization(cacheKey, privateKey, credentials.teamId, credentials.keyId);
    } catch {
      return outcome('not_sent', 'APNS_INVALID_CREDENTIALS');
    }

    try {
      const response = await this.transport.execute({ kind: 'apns', environment, deviceToken: input.deviceToken,
        authorization, topic: credentials.bundleId, attemptId: input.attemptId, body });
      return this.interpret(response);
    } catch (error) {
      // These transport guards guarantee rejection before a network send.
      if (error instanceof PushTransportError && error.kind === 'disabled') return outcome('not_sent', 'APNS_TRANSPORT_DISABLED');
      if (error instanceof PushTransportError && error.kind === 'invalid_request') return outcome('not_sent', 'APNS_INVALID_REQUEST');
      return outcome('delivery_unknown', 'APNS_TRANSPORT_FAILURE');
    }
  }

  private authorization(cacheKey: string, privateKey: KeyObject, teamId: string, keyId: string): string {
    const now = this.now();
    if (!Number.isFinite(now) || now < 0 || !Number.isSafeInteger(Math.floor(now / 1000))) throw new Error('INVALID_CLOCK');
    const cached = this.tokens.get(cacheKey);
    if (cached && now >= cached.createdAt && now - cached.createdAt < TOKEN_LIFETIME_MS) {
      this.tokens.delete(cacheKey);
      this.tokens.set(cacheKey, cached);
      return cached.token;
    }
    // Expired entries and clock rollback must not keep stale or future-dated JWTs.
    for (const [key, entry] of this.tokens) {
      if (now < entry.createdAt || now - entry.createdAt >= TOKEN_LIFETIME_MS) this.tokens.delete(key);
    }
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ iss: teamId, iat: Math.floor(now / 1000) })).toString('base64url');
    const unsigned = `${header}.${claims}`;
    const signature = sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const token = `${unsigned}.${signature}`;
    this.tokens.set(cacheKey, { token, createdAt: now });
    while (this.tokens.size > MAX_CACHED_TOKENS) this.tokens.delete(this.tokens.keys().next().value);
    return token;
  }

  private interpret(response: PushTransportResponse): PushOutcome {
    if (!response || !Number.isInteger(response.status) || typeof response.body !== 'string'
      || Buffer.byteLength(response.body, 'utf8') > MAX_RESPONSE_BYTES) return outcome('delivery_unknown', 'APNS_INVALID_RESPONSE');
    if (response.status === 200) {
      return response.body === '' ? outcome('provider_accepted', 'APNS_ACCEPTED') : outcome('delivery_unknown', 'APNS_INVALID_RESPONSE');
    }
    if (response.status >= 500 && response.status <= 599) return outcome('delivery_unknown', 'APNS_PROVIDER_UNAVAILABLE');
    if (response.status < 400 || response.status > 499) return outcome('delivery_unknown', 'APNS_INVALID_RESPONSE');
    const payload = jsonObject(response.body);
    if (!payload || typeof payload.reason !== 'string') return outcome('delivery_unknown', 'APNS_INVALID_RESPONSE');
    const code = REJECTIONS.get(`${response.status}:${payload.reason}`);
    if (!code) return outcome('provider_rejected', 'APNS_REJECTED');
    const invalidToken = response.status === 410 && (payload.reason === 'Unregistered' || payload.reason === 'ExpiredToken');
    return outcome('provider_rejected', code, invalidToken);
  }
}
