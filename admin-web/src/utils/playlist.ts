import type { Category, Style, Track } from '../types/song';
import type { Entry } from '../types/submission';

export const categoryNames: Record<Category, string> = { kpop: 'KPOP', home: '宅舞', other: '其他', unclassified: '未分类' };
export const categories = (Object.keys(categoryNames) as Category[]).map(value => ({ value, label: categoryNames[value] }));
export const styles = categories.filter(c => c.value !== 'unclassified');
export const segmentTypes = [
  { value: 'full', label: '全曲' }, { value: 'hook', label: '副歌' }, { value: 'instruction', label: '手写段落' },
] as const;
export interface PickedSong {
  key: string;
  track?: Track;
  title: string;
  artist: string;
  category: Category;
  clip: string;
  instruction: string;
  reference: string;
  note: string;
}

export function pickTrack(list: PickedSong[], track: Track, clip: string): PickedSong[] {
  const key = `track-${track.id}`;
  const current = list.find(row => row.key === key);
  const next: PickedSong = {
    key, track, title: track.title, artist: track.artist, category: track.styles[0] ?? 'unclassified',
    clip, instruction: '', reference: current?.reference ?? '', note: current?.note ?? '',
  };
  return current ? list.map(row => row.key === key ? next : row) : [...list, next];
}

export function validateSelection(songs: PickedSong[]) {
  if (!songs.length || songs.length > 50) return '请选择 1 至 50 首歌';
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
  const seen = new Set<string>();
  for (const row of songs) {
    if (!row.title.trim() || (row.category === 'kpop' && !row.artist.trim())) return '请填写歌名，KPOP 还需要歌手或组合';
    const key = JSON.stringify([normalize(row.artist), normalize(row.title)]);
    if (seen.has(key)) return `《${row.title}》已在清单中，每首歌只选一个段落`;
    seen.add(key);
    if (row.clip === 'instruction' && !row.instruction.trim()) return `请填写《${row.title}》的播放段落`;
    if (row.track && !row.track.clips.some(clip => clip.key === row.clip)) return `请重选《${row.title}》的段落`;
  }
}

export function toEntry(song: PickedSong): Entry {
  const fields = { reference: song.reference, note: song.note };
  if (song.track) return { ...fields, trackId: song.track.id, version: song.track.version, clip: song.clip };
  return {
    ...fields,
    manual: { title: song.title.trim(), artist: song.artist.trim(), style: song.category as Style },
    clip: song.clip as 'full' | 'hook' | 'instruction',
    ...(song.clip === 'instruction' ? { instruction: song.instruction } : {}),
  };
}
