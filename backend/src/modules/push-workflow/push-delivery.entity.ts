import {Column,CreateDateColumn,Entity,Index,PrimaryColumn,UpdateDateColumn} from 'typeorm';
export type DeliveryStatus='draft'|'approved'|'claimed'|'simulated'|'provider_accepted'|'provider_rejected'|'delivery_unknown'|'blocked'|'canceled';
@Entity('organizer_push_deliveries')
@Index('uq_push_delivery_owner_key',['organizer_id','idempotency_key'],{unique:true})
@Index('ix_push_delivery_owner_created',['organizer_id','created_at'])
export class PushDelivery {
 @PrimaryColumn({type:'char',length:36})id:string;
 @Column()organizer_id:number;
 @Column({type:'char',length:36})device_id:string;
 @Column()user_id:number;
 @Column({length:24})provider:string;
 @Column({length:8})mode:'dry_run'|'live';
 @Column({length:24,default:'draft'})status:DeliveryStatus;
 @Column({type:'int',unsigned:true,default:1})revision:number;
 @Column({type:'int',unsigned:true})config_revision:number;
 @Column({type:'int',unsigned:true})device_revision:number;
 @Column({type:'char',length:64})app_fingerprint:string;
 @Column({type:'text',select:false})payload_ciphertext:string;
 @Column({type:'char',length:36})idempotency_key:string;
 @Column({type:'char',length:64,select:false})request_hash:string;
 @Column({type:'char',length:64,nullable:true,select:false})approval_hash:string|null;
 @Column({type:'char',length:36,nullable:true,select:false})claim_token:string|null;
 @Column({type:'datetime',precision:6,nullable:true})approved_at:Date|null;
 @Column({type:'datetime',precision:6,nullable:true})approval_expires_at:Date|null;
 @Column({type:'datetime',precision:6,nullable:true})claimed_at:Date|null;
 @Column({type:'datetime',precision:6,nullable:true})finished_at:Date|null;
 @Column({length:64,default:'DRAFT'})result_code:string;
 @CreateDateColumn()created_at:Date;
 @UpdateDateColumn()updated_at:Date;
}
