import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { PushProvider } from './push-channel.catalog';
@Entity('organizer_push_channels')
@Index('uq_push_channel_owner_provider', ['organizer_id','provider'], {unique:true})
export class PushChannel {
  @PrimaryGeneratedColumn() id: number;
  @Column() organizer_id: number;
  @Column({length:24}) provider: PushProvider;
  @Column({length:16,default:'disabled'}) mode: 'disabled' | 'dry_run' | 'live';
  @Column({type:'json'}) fields: Record<string,string>;
  @Column({type:'text',nullable:true,select:false}) secrets_ciphertext: string | null;
  @Column({type:'json'}) secret_presence: Record<string,boolean>;
  @Column({type:'int',unsigned:true,default:1}) revision: number;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}
@Entity('organizer_push_logs')
@Index('uq_push_log_owner_key', ['organizer_id','idempotency_key'], {unique:true})
@Index('ix_push_log_owner_id',['organizer_id','id'])
export class PushChannelLog {
  @PrimaryGeneratedColumn() id: number;
  @Column() organizer_id: number;
  @Column({length:24}) provider: PushProvider;
  @Column({length:24}) operation: 'config_updated' | 'dry_run';
  @Column({length:24}) status: 'saved_disabled' | 'saved_dry_run' | 'saved_live' | 'simulated_success' | 'simulated_failure';
  @Column({length:40}) code: string;
  @Column({type:'int',unsigned:true}) config_revision: number;
  @Column({length:36,nullable:true}) idempotency_key: string | null;
  @Column({length:16,nullable:true}) scenario: 'accepted' | 'rejected' | null;
  @CreateDateColumn() created_at: Date;
}
