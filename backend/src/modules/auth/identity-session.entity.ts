import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { User } from '../users/entities/user.entity';

// The bearer itself is never persisted. Each login can be revoked independently.
@Entity('identity_sessions')
export class IdentitySession {
  @PrimaryColumn({ length: 36 }) id: string;
  @Column() user_id: number;
  @Index() @Column({ type: 'datetime' }) expires_at: Date;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' }) user: User;
}
