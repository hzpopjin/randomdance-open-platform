import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

@Entity('client_events')
@Index(['received_at', 'id'])
export class ClientEvent {
  @PrimaryGeneratedColumn() id: number;
  @Column({ length: 36, unique: true }) event_id: string;
  @Column({ length: 32 }) event_type: string;
  @Column({ length: 16 }) result: string;
  @Column({ length: 16 }) platform: string;
  @Column() auth_user_id: number;
  @CreateDateColumn() received_at: Date;
}
