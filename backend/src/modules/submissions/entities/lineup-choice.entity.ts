import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { Session } from '../../sessions/entities/session.entity';

@Entity('event_lineup_choices')
export class LineupChoice {
  @PrimaryColumn() session_id: number;
  @PrimaryColumn({ length: 64 }) group_key: string;
  @Column({ length: 80 }) choice: string;
  @Column({ length: 64 }) basis: string;
  @Column() version: number;
  @Column() decided_by: number;
  @UpdateDateColumn() updated_at: Date;
  @ManyToOne(() => Session, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'session_id' }) session: Session;
}
