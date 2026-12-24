import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { PushProvider } from '../push-channels/push-channel.catalog';

export type PushConsentStatus = 'pending' | 'active' | 'withdrawn';
export type PushChallengeState = 'pending' | 'sending' | 'sent' | 'unknown' | 'failed' | 'simulated' | 'verified';

@Entity('push_devices')
@Index('uq_push_device_token', ['organizer_id', 'provider', 'app_fingerprint', 'token_hash'], { unique: true })
@Index('ix_push_device_user', ['user_id', 'created_at'])
@Index('ix_push_device_organizer', ['organizer_id', 'consent_status'])
export class PushDevice {
  @PrimaryColumn({ type: 'char', length: 36 }) id: string;
  @Column() organizer_id: number;
  @Column() user_id: number;
  @Column({ length: 24 }) provider: PushProvider;
  @Column({ length: 128 }) app_identifier: string;
  @Column({ type: 'char', length: 64 }) app_fingerprint: string;
  @Column({ type: 'char', length: 64, select: false }) token_hash: string;
  @Column({ type: 'text', nullable: true, select: false }) token_ciphertext: string | null;
  @Column({ length: 16, default: 'pending' }) consent_status: PushConsentStatus;
  @Column({ type: 'datetime', precision: 3, nullable: true }) verified_at: Date | null;
  @Column({ type: 'datetime', precision: 3, nullable: true, select: false }) ownership_verified_at: Date | null;
  @Column({ type: 'int', unsigned: true, default: 1 }) revision: number;
  @CreateDateColumn({ precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' }) created_at: Date;
  @UpdateDateColumn({ precision: 3, default: () => 'CURRENT_TIMESTAMP(3)', onUpdate: 'CURRENT_TIMESTAMP(3)' }) updated_at: Date;
}

@Entity('push_device_challenges')
@Index('uq_push_challenge_owner_user_key', ['organizer_id', 'user_id', 'idempotency_key'], { unique: true })
@Index('ix_push_challenge_user_created', ['user_id', 'created_at'])
@Index('ix_push_challenge_device', ['device_id', 'created_at'])
export class PushDeviceChallenge {
  @PrimaryColumn({ type: 'char', length: 36 }) id: string;
  @Column({ type: 'char', length: 36 }) device_id: string;
  @Column() organizer_id: number;
  @Column() user_id: number;
  @Column({ type: 'int', unsigned: true }) config_revision: number;
  @Column({ type: 'int', unsigned: true }) device_revision: number;
  @Column({ type: 'char', length: 36 }) idempotency_key: string;
  @Column({ type: 'char', length: 64, select: false }) request_hash: string;
  @Column({ type: 'char', length: 64, nullable: true, select: false }) code_hash: string | null;
  @Column({ length: 16 }) mode: 'live' | 'dry_run';
  @Column({ length: 16, default: 'pending' }) state: PushChallengeState;
  @Column({ type: 'tinyint', unsigned: true, default: 0 }) attempts: number;
  @Column({ type: 'datetime', precision: 3 }) expires_at: Date;
  @CreateDateColumn({ precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' }) created_at: Date;
}
