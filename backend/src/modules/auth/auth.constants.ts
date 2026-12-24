export const JWT_IDENTITY_VERSION = 2;
export const JWT_SCOPE = { issuer: 'rd-open:identity', audience: 'rd-open:web' };

export function jwtSecret(input?: string) {
  const secret = input?.trim();
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET 需要至少 32 字节的独立密钥');
  return secret;
}
