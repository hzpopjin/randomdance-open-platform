import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { DataSource, EntityManager, MoreThanOrEqual } from 'typeorm';
import { UUID_V4, validApnsToken, validAppIdentifier, validHuaweiToken } from '../push-adapters/push-adapter.types';
import { catalog, exact, revision } from '../push-channels/push-channel.catalog';
import { PushChannel } from '../push-channels/push-channel.entity';
import { PushActor } from '../push-channels/push-channel.service';
import { User } from '../users/entities/user.entity';
import { PushDevice, PushDeviceChallenge } from './push-device.entity';
import { PushFlowCrypto } from './push-flow-crypto.service';
import { PushFlowRuntime } from './push-flow-runtime.service';

const MAX_ATTEMPTS = 5;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class PushDeviceService {
  constructor(private readonly db: DataSource, private readonly runtime: PushFlowRuntime, private readonly crypto: PushFlowCrypto) {}

  private actorId(actor: PushActor): number {
    if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1 || actor.is_guest !== 0 || actor.status !== 1) throw new ForbiddenException('请使用有效的正式账号');
    return actor.id;
  }
  private uuid(value: unknown): string {
    if (typeof value !== 'string' || !UUID_V4.test(value)) throw new BadRequestException('请求标识格式不正确');
    return value;
  }
  private async registered(manager: EntityManager, userId: number, lock = false): Promise<User> {
    const user = await manager.getRepository(User).findOne({ where: { id: userId }, ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
    if (!user || user.status !== 1 || user.is_guest !== 0) throw new ForbiddenException('请使用有效的正式账号');
    return user;
  }
  private async organizer(manager: EntityManager, owner: number): Promise<User> {
    const user = await manager.getRepository(User).findOne({ where: { id: owner } });
    if (!user || user.status !== 1 || user.is_guest !== 0 || ![1, 2].includes(user.role)) throw new NotFoundException('主办方不可用');
    return user;
  }
  private async safe<T>(action: () => Promise<T>): Promise<T> {
    try { return await action(); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      if (error?.code === 'ER_DUP_ENTRY' || error?.driverError?.code === 'ER_DUP_ENTRY') throw new ConflictException('设备登记已变更，请刷新后重试');
      // SQL failures may contain device tokens or encrypted snapshots in parameters.
      // Never return/log driver errors or vendor response bodies.
      throw new ServiceUnavailableException('设备通知服务暂不可用');
    }
  }
  private publicDevice(row: PushDevice, challenge?: PushDeviceChallenge | null) {
    return {
      id: row.id, organizerId: row.organizer_id, userId: row.user_id, provider: row.provider,
      appIdentifier: row.app_identifier, consentStatus: row.consent_status,
      verified: row.consent_status === 'active' && !!row.verified_at, revision: row.revision,
      ...(challenge ? { challenge: { id: challenge.id, state: challenge.state, mode: challenge.mode, expiresAt: challenge.expires_at, attemptsRemaining: Math.max(0, MAX_ATTEMPTS - challenge.attempts) } } : {}),
      createdAt: row.created_at,
    };
  }
  private codeValue(challengeId: string, code: string): string { return `device-challenge:v1:${challengeId}:${code}`; }
  private async lockedDevice(manager: EntityManager, deviceId: string, userId: number, token = false): Promise<PushDevice> {
    const query = manager.getRepository(PushDevice).createQueryBuilder('d')
      .addSelect('d.ownership_verified_at').where('d.id = :id AND d.user_id = :userId', { id: deviceId, userId });
    if (token) query.addSelect('d.token_ciphertext');
    const device = await query.setLock('pessimistic_write').getOne();
    if (!device) throw new NotFoundException('设备登记不存在');
    return device;
  }
  private async lockedChallenge(manager: EntityManager, challengeId: string, deviceId: string, userId: number): Promise<PushDeviceChallenge> {
    const challenge = await manager.getRepository(PushDeviceChallenge).createQueryBuilder('v').addSelect('v.code_hash')
      .where('v.id = :id AND v.device_id = :deviceId AND v.user_id = :userId', { id: challengeId, deviceId, userId })
      .setLock('pessimistic_write').getOne();
    if (!challenge) throw new NotFoundException('设备验证不存在');
    return challenge;
  }
  private current(device: PushDevice, challenge: PushDeviceChallenge, config: PushChannel): boolean {
    return device.user_id === challenge.user_id && device.organizer_id === challenge.organizer_id
      && device.id === challenge.device_id && device.consent_status === 'pending' && !device.verified_at
      && device.revision === challenge.device_revision && config.revision === challenge.config_revision
      && device.app_identifier === this.runtime.appIdentifier(config) && device.app_fingerprint === this.runtime.appFingerprint(config)
      && challenge.expires_at.getTime() > Date.now() && challenge.attempts < MAX_ATTEMPTS;
  }
  private async invalidate(manager: EntityManager, deviceId: string): Promise<void> {
    await manager.getRepository(PushDeviceChallenge).update({ device_id: deviceId }, { state: 'failed', code_hash: null });
  }

  enroll(input: unknown, actor: PushActor) {
    // Snapshot the authenticated actor before the first await; request objects are not trusted state.
    const userId = this.actorId(actor);
    const raw = exact(input, ['organizerId', 'provider', 'appIdentifier', 'deviceToken', 'consent', 'idempotencyKey']);
    if (!Number.isSafeInteger(raw.organizerId) || Number(raw.organizerId) < 1 || Number(raw.organizerId) > 2147483647 || raw.consent !== true) throw new BadRequestException('请明确同意指定主办方的活动服务通知');
    const owner = Number(raw.organizerId), schema = catalog(raw.provider), key = this.uuid(raw.idempotencyKey);
    const validToken = schema.platform === 'ios' ? validApnsToken(raw.deviceToken) : schema.provider === 'xiaomi' ? typeof raw.deviceToken === 'string' && /^[A-Za-z0-9._:~-]{1,2048}$/.test(raw.deviceToken) : schema.provider === 'oppo' ? typeof raw.deviceToken === 'string' && /^[A-Za-z0-9_-]{1,2048}$/.test(raw.deviceToken) : validHuaweiToken(raw.deviceToken);
    if (!validAppIdentifier(raw.appIdentifier) || !validToken) throw new BadRequestException('设备或应用标识格式不正确');
    // APNs is hexadecimal, so normalize casing before binding ownership/idempotency.
    const token = schema.platform === 'ios' ? String(raw.deviceToken).toLowerCase() : String(raw.deviceToken);
    const appIdentifier = String(raw.appIdentifier);
    return this.safe(async () => {
      const requestHash = this.crypto.digest(JSON.stringify(['device-enroll', owner, userId, schema.provider, appIdentifier, token, true]));
      const challengeId = randomUUID(), code = randomInt(0, 100000000).toString().padStart(8, '0');
      const result = await this.db.transaction('READ COMMITTED', async manager => {
        // A real user row serializes all this user's provider/organizer registrations.
        await this.registered(manager, userId, true);
        await this.organizer(manager, owner);
        const challenges = manager.getRepository(PushDeviceChallenge), devices = manager.getRepository(PushDevice);
        const previous = await challenges.createQueryBuilder('v').addSelect('v.request_hash')
          .where('v.organizer_id = :owner AND v.user_id = :userId AND v.idempotency_key = :key', { owner, userId, key }).getOne();
        if (previous) {
          if (previous.request_hash !== requestHash) throw new ConflictException('幂等键已用于其他设备登记');
          const device = await devices.findOne({ where: { id: previous.device_id, user_id: userId } });
          if (!device) throw new ConflictException('设备登记已变更，请刷新后重试');
          return { device, challenge: previous, dispatch: false };
        }
        const now = Date.now();
        const hourly = await challenges.count({ where: { user_id: userId, created_at: MoreThanOrEqual(new Date(now - 60 * 60 * 1000)) } });
        const daily = await challenges.count({ where: { user_id: userId, created_at: MoreThanOrEqual(new Date(now - 24 * 60 * 60 * 1000)) } });
        if (hourly >= 3 || daily >= 10) throw new HttpException('设备验证请求过于频繁，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
        const config = await this.runtime.loadConfig(manager, owner, schema.provider, true);
        if (this.runtime.appIdentifier(config) !== appIdentifier) throw new ConflictException('应用配置已变更，请刷新后重试');
        const fingerprint = this.runtime.appFingerprint(config);
        const tokenHash = this.crypto.digest(JSON.stringify(['device-token', owner, schema.provider, fingerprint, token]));
        const existing = await devices.createQueryBuilder('d').addSelect('d.ownership_verified_at').where('d.organizer_id=:owner AND d.provider=:provider AND d.app_fingerprint=:fingerprint AND d.token_hash=:tokenHash', {owner,provider:schema.provider,fingerprint,tokenHash}).setLock('pessimistic_write').getOne();
        // Verified/withdrawn ownership is never transferred. An unverified pending
        // reservation expires with its challenge so a copied token cannot squat forever.
        if (existing && existing.user_id !== userId) {
          const latest = await challenges.findOne({ where: { device_id: existing.id, device_revision: existing.revision }, order: { created_at: 'DESC', id: 'DESC' } });
          if (existing.ownership_verified_at || existing.verified_at || (existing.consent_status !== 'withdrawn' && (existing.consent_status !== 'pending' || !latest || latest.expires_at.getTime() > now))) throw new ConflictException('设备登记不可用');
        }
        if (existing?.consent_status === 'active' && existing.verified_at) throw new ConflictException('设备已完成登记');
        const id = existing?.id || randomUUID();
        if (existing) await this.invalidate(manager, id);
        const device = await devices.save(devices.create({ ...existing, id, organizer_id: owner, user_id: userId,
          provider: schema.provider, app_identifier: appIdentifier, app_fingerprint: fingerprint, token_hash: tokenHash,
          token_ciphertext: this.crypto.encrypt({ deviceToken: token }, owner, 'device-token', id),
          consent_status: 'pending', verified_at: null, ownership_verified_at: existing?.ownership_verified_at || null, revision: existing ? existing.revision + 1 : 1 }));
        const live = this.runtime.liveEnabled() && this.runtime.verificationReady(config);
        const challenge = await challenges.save(challenges.create({ id: challengeId, device_id: id, organizer_id: owner, user_id: userId,
          config_revision: config.revision, device_revision: device.revision, idempotency_key: key, request_hash: requestHash,
          code_hash: this.crypto.digest(this.codeValue(challengeId, code)), mode: live ? 'live' : 'dry_run',
          state: live ? 'pending' : 'simulated', attempts: 0, expires_at: new Date(now + CHALLENGE_TTL_MS) }));
        return { device, challenge, dispatch: live };
      });
      if (result.dispatch) await this.sendChallenge(result.device.id, challengeId, userId, code);
      // Public DTOs are allowlists; neither plaintext code nor token/envelope is returned.
      return this.readOne(result.device.id, userId, result.challenge.id);
    });
  }

  /** Only the creator of a new live challenge enters this path. A replay never resumes it. */
  private async sendChallenge(deviceId: string, challengeId: string, userId: number, code: string): Promise<void> {
    const stub = await this.db.getRepository(PushDevice).findOne({ where: { id: deviceId, user_id: userId } });
    if (!stub) return;
    const claim = await this.db.transaction('READ COMMITTED', async manager => {
      const config = await this.runtime.loadConfig(manager, stub.organizer_id, stub.provider, true);
      const device = await this.lockedDevice(manager, deviceId, userId);
      const challenge = await this.lockedChallenge(manager, challengeId, deviceId, userId);
      if (challenge.state !== 'pending') return false;
      if (challenge.mode !== 'live' || !this.current(device, challenge, config) || !this.runtime.liveEnabled() || !this.runtime.verificationReady(config)) {
        challenge.state = 'failed'; challenge.code_hash = null;
        await manager.getRepository(PushDeviceChallenge).save(challenge); return false;
      }
      challenge.state = 'sending';
      await manager.getRepository(PushDeviceChallenge).save(challenge);
      return true;
    });
    if (!claim) return;
    // The sending claim is committed before network I/O. Crashes leave a non-retriable
    // sending/ambiguous attempt rather than allowing a duplicate verification push.
    await this.db.transaction('READ COMMITTED', async manager => {
      const config = await this.runtime.loadConfig(manager, stub.organizer_id, stub.provider, true);
      const device = await this.lockedDevice(manager, deviceId, userId, true);
      const challenge = await this.lockedChallenge(manager, challengeId, deviceId, userId);
      if (challenge.state !== 'sending') return;
      const challenges = manager.getRepository(PushDeviceChallenge);
      if (challenge.mode !== 'live' || !this.current(device, challenge, config) || !this.runtime.liveEnabled() || !this.runtime.verificationReady(config)) {
        challenge.state = 'failed'; challenge.code_hash = null; await challenges.save(challenge); return;
      }
      // Locks stay held until provider submission finishes: a committed withdrawal
      // or config edit can never be skipped between the final check and submission.
      await this.registered(manager, userId); await this.organizer(manager, device.organizer_id);
      const payload = this.crypto.decrypt<{ deviceToken: string }>(device.token_ciphertext, device.organizer_id, 'device-token', device.id);
      if (!this.crypto.matches(this.codeValue(challengeId, code), challenge.code_hash)) {
        challenge.state = 'failed'; challenge.code_hash = null; await challenges.save(challenge); return;
      }
      try {
        const outcome = await this.runtime.send(config, payload.deviceToken,
          { title: '随机舞蹈设备验证', body: `验证码 ${code}，5 分钟内有效。用于确认本设备接收该主办方的活动服务通知。` },
          challenge.id, { purpose: 'verification', verificationCode: code });
        challenge.state = outcome.state === 'provider_accepted' ? 'sent' : outcome.state === 'delivery_unknown' ? 'unknown' : 'failed';
        if (challenge.state !== 'sent') challenge.code_hash = null;
      } catch {
        // An unexpected adapter failure may follow submission. Never retry or
        // mistake an unknown outcome for proof that this user owns the token.
        challenge.state = 'unknown'; challenge.code_hash = null;
      }
      await challenges.save(challenge);
    });
  }

  private async readOne(deviceId: string, userId: number, challengeId?: string) {
    const device = await this.db.getRepository(PushDevice).findOne({ where: { id: deviceId, user_id: userId } });
    if (!device) throw new NotFoundException('设备登记不存在');
    const challenge = challengeId ? await this.db.getRepository(PushDeviceChallenge).findOne({ where: { id: challengeId, device_id: device.id, user_id: userId } }) : null;
    return this.publicDevice(device, challenge);
  }
  list(actor: PushActor) {
    const userId = this.actorId(actor);
    return this.safe(async () => {
      const rows = await this.db.getRepository(PushDevice).find({ where: { user_id: userId }, order: { created_at: 'DESC', id: 'DESC' }, take: 100 });
      const items = [];
      for (const device of rows) {
        const challenge = await this.db.getRepository(PushDeviceChallenge).findOne({ where: { device_id: device.id, user_id: userId }, order: { created_at: 'DESC', id: 'DESC' } });
        items.push(this.publicDevice(device, challenge));
      }
      return { items };
    });
  }
  channels(input: unknown, actor: PushActor) {
    this.actorId(actor);
    const raw = exact(input, ['organizerId']);
    if (typeof raw.organizerId !== 'string' || !/^[1-9][0-9]{0,9}$/.test(raw.organizerId) || Number(raw.organizerId) > 2147483647) throw new BadRequestException('主办方标识格式不正确');
    const owner = Number(raw.organizerId);
    return this.safe(async () => {
      await this.organizer(this.db.manager, owner);
      const rows = await this.db.getRepository(PushChannel).find({ where: { organizer_id: owner }, order: { provider: 'ASC' } });
      return { liveEnabled: this.runtime.liveEnabled(), items: rows.map(row => { const schema = catalog(row.provider); return { provider: row.provider, appIdentifier: this.runtime.appIdentifier(row), configured: row.mode !== 'disabled' && schema.requiredFields.every(key => !!row.fields[key]) && schema.requiredSecrets.every(key => row.secret_presence[key] === true), verificationReady: this.runtime.liveEnabled() && this.runtime.verificationReady(row) }; }) };
    });
  }
  confirm(id: string, input: unknown, actor: PushActor) {
    const userId = this.actorId(actor), deviceId = this.uuid(id), raw = exact(input, ['challengeId', 'code']);
    const challengeId = this.uuid(raw.challengeId);
    if (typeof raw.code !== 'string' || !/^\d{8}$/.test(raw.code)) throw new BadRequestException('验证码应为8位数字');
    const code = raw.code;
    return this.safe(async () => {
      const result = await this.db.transaction('READ COMMITTED', async manager => {
        await this.registered(manager, userId);
        const stub = await manager.getRepository(PushDevice).findOne({ where: { id: deviceId, user_id: userId } });
        if (!stub) throw new NotFoundException('设备登记不存在');
        // Same lock order as submission: config -> device -> challenge.
        const config = await this.runtime.loadConfig(manager, stub.organizer_id, stub.provider, true);
        const device = await this.lockedDevice(manager, deviceId, userId);
        const challenge = await this.lockedChallenge(manager, challengeId, deviceId, userId);
        await this.organizer(manager, device.organizer_id);
        if (challenge.state === 'verified' && challenge.mode === 'live' && device.consent_status === 'active' && !!device.verified_at
          && device.revision === challenge.device_revision + 1) return { response: this.publicDevice(device, challenge), rejected: false };
        if (challenge.mode !== 'live' || challenge.state !== 'sent' || !this.current(device, challenge, config)
          || !this.runtime.liveEnabled() || !this.runtime.verificationReady(config)) return { response: null, rejected: true };
        if (!this.crypto.matches(this.codeValue(challengeId, code), challenge.code_hash)) {
          challenge.attempts += 1;
          if (challenge.attempts >= MAX_ATTEMPTS) { challenge.state = 'failed'; challenge.code_hash = null; }
          await manager.getRepository(PushDeviceChallenge).save(challenge);
          // Return, commit the attempt counter, then reject outside the transaction.
          return { response: null, rejected: true };
        }
        device.consent_status = 'active'; device.verified_at = new Date(); device.ownership_verified_at = device.ownership_verified_at || device.verified_at; device.revision += 1;
        challenge.state = 'verified'; challenge.code_hash = null;
        await manager.getRepository(PushDevice).save(device);
        await manager.getRepository(PushDeviceChallenge).save(challenge);
        return { response: this.publicDevice(device, challenge), rejected: false };
      });
      if (result.rejected) throw new BadRequestException('验证未通过或已失效');
      return result.response;
    });
  }
  withdraw(id: string, input: unknown, actor: PushActor) {
    const userId = this.actorId(actor), deviceId = this.uuid(id), raw = exact(input, ['revision']), expected = revision(raw.revision);
    return this.safe(() => this.db.transaction('READ COMMITTED', async manager => {
      await this.registered(manager, userId);
      const device = await this.lockedDevice(manager, deviceId, userId);
      if (device.revision !== expected) throw new ConflictException('设备登记已变更，请刷新后重试');
      if (device.consent_status !== 'withdrawn') {
        device.consent_status = 'withdrawn'; device.verified_at = null; device.token_ciphertext = null; device.revision += 1;
        await manager.getRepository(PushDevice).save(device);
      }
      await this.invalidate(manager, deviceId);
      return this.publicDevice(device);
    }));
  }
}
