import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

export const STYLES = ['kpop', 'home', 'other'] as const;
export type Style = typeof STYLES[number];
export const CATEGORIES = [...STYLES, 'unclassified'] as const;
export type Category = typeof CATEGORIES[number];

export interface Clip {
  key: string;
  name: string;
  caption: string;
  retired: boolean;
  // Server-generated basename only. Never serialize the storage handle.
  asset?: string;
}

@Entity('catalog_tracks')
@Index(['archived', 'id'])
export class Song {
  @PrimaryGeneratedColumn() id: number;
  @Column({ length: 256 }) title: string;
  @Column({ length: 128 }) artist: string;
  @Column({ length: 160 }) topic: string;
  @Column({ type: 'json' }) aliases: string[];
  @Column({ type: 'json' }) styles: Style[];
  @Column({ type: 'json' }) clips: Clip[];
  @Column({ type: 'boolean', default: false }) archived: boolean;
  @Column({ type: 'int', default: 1 }) version: number;
  @Column({ length: 64, unique: true }) identity: string;
  @Column({ length: 64 }) artistKey: string;
  @Column({ length: 64 }) topicKey: string;
  @Column({ type: 'text' }) searchable: string;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}

@Entity('catalog_terms')
export class SharedTerm {
  @PrimaryGeneratedColumn() id: number;
  @Column({ length: 64, unique: true }) groupKey: string;
  @Column({ type: 'json' }) aliases: string[];
  @Column({ type: 'text' }) searchable: string;
  @Column({ type: 'int', default: 1 }) version: number;
}
