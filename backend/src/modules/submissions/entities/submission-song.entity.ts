import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn } from 'typeorm';
import { Submission } from './submission.entity';
import { Category } from '../../songs/entities/song.entity';

@Entity('submission_songs')
export class SubmissionSong {
  @PrimaryGeneratedColumn() id: number;
  @Column() submission_id: number;
  @Column({ type: 'int', nullable: true }) song_id: number | null;
  @Column({ length: 256 }) song_name: string;
  @Column({ length: 128 }) artist_name: string;
  @Column({ length: 20 }) original_category: Category;
  @Column({ length: 20 }) category: Category;
  @Column({ length: 80 }) clip_key: string;
  @Column({ length: 64 }) clip_name: string;
  @Column({ length: 256 }) clip_caption: string;
  @Column({ length: 64 }) clip_stamp: string;
  @Column({ length: 1024 }) reference: string;
  @Column({ length: 512 }) note: string;
  @Column() sort_order: number;
  @ManyToOne(() => Submission, (s) => s.songs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'submission_id' }) submission: Submission;
}
