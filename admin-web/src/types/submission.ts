import type { SubmissionStatus } from './api';
import type { Category, Clip, Style } from './song';

export interface Submission {
  id: number;
  user_id: number;
  user_nickname?: string;
  username?: string;
  session_id: number;
  session_name: string;
  status: SubmissionStatus;
  review_comment?: string;
  song_count: number;
  custom_song_count?: number;
  created_at: string;
  updated_at: string;
}

export interface SubmissionDetail extends Submission {
  songs: SubmissionSong[];
}

export interface SubmissionSong {
  id: number;
  song_id: number | null;
  song_name: string;
  artist_name: string;
  category: Category;
  original_category: Category;
  clip: Pick<Clip, 'key' | 'name' | 'caption'>;
  reference: string;
  note: string;
}

export type ManualSong = { title: string; artist?: string; style: Style };
export type Entry = { reference?: string; note?: string } & (
  { trackId: number; version: number; clip: string } |
  { manual: ManualSong; clip: 'full' | 'hook' | 'instruction'; instruction?: string }
);

export interface SubmissionStatisticsSong {
  artist_name: string;
  song_name: string;
  count: number;
}

export interface SubmissionStatistics {
  hot_songs: SubmissionStatisticsSong[];
  custom_songs: SubmissionStatisticsSong[];
  session_stats: Array<{ session_name: string; count: number }>;
  total_submissions: number;
}

export interface LineupRow {
  group: string;
  trackId: number | null;
  title: string;
  artist: string;
  category: Category;
  count: number;
  votes: (Clip & { count: number; available: boolean })[];
  options: Clip[];
  state: 'automatic' | 'confirmed' | 'pending';
  reason: string;
  selected: Clip | null;
  token: string;
}

export interface Lineup { eventId: number; cancelled: boolean; rows: LineupRow[] }
export type ExportKind = 'all' | 'standard' | 'home';
