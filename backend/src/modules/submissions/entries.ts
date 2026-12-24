import { BadRequestException, ConflictException } from '@nestjs/common';
import { createFormFingerprint as digest } from '../../common/utils/form-deduplication.util';
import { fields, integer, items, option, text } from '../../common/utils/input';
import { clipStamp, trackIdentity } from '../songs/catalog';
import { Category, Clip, Song, STYLES } from '../songs/entities/song.entity';
import { SubmissionSong } from './entities/submission-song.entity';

function original(value: unknown, name: string, max: number) {
  text(value, name, max, true);
  return typeof value === 'string' ? value : '';
}

function parseEntry(value: unknown) {
  const data = fields(value, ['trackId', 'version', 'manual', 'clip', 'instruction', 'reference', 'note']);
  const common = {
    reference: original(data.reference, '参考', 1024),
    note: original(data.note, '备注', 512),
  };
  if (data.trackId !== undefined) {
    if (data.manual !== undefined || data.instruction !== undefined) {
      throw new BadRequestException('库内曲目不能自行指定元数据');
    }
    return {
      ...common, trackId: integer(data.trackId, '曲目编号'), version: integer(data.version, '曲目版本'),
      clip: text(data.clip, '段落', 36), manual: null, instruction: '',
    };
  }
  if (data.version !== undefined) throw new BadRequestException('手填曲目不接受版本');
  const manual = fields(data.manual, ['title', 'artist', 'style']);
  const style = option(manual.style, STYLES, '手填分类');
  const clip = option(data.clip, ['full', 'hook', 'instruction'] as const, '播放段落');
  if (clip !== 'instruction' && data.instruction !== undefined) throw new BadRequestException('只在手写段落时填写说明');
  if (clip === 'instruction') text(data.instruction, '手写段落', 256);
  return {
    ...common, trackId: null, version: null, clip,
    instruction: original(data.instruction, '手写段落', 256),
    manual: { title: text(manual.title, '歌曲名', 256), artist: text(manual.artist, '歌手或组合', 128, style !== 'kpop'), style },
  };
}

export function parseRequest(body: unknown) {
  const data = fields(body, ['eventId', 'entries']);
  const entries = items(data.entries, '歌曲列表', 50, 1).map(parseEntry);
  return { eventId: integer(data.eventId, '场次编号'), entries };
}

export function snapshots(entries: ReturnType<typeof parseEntry>[], tracks: Song[]) {
  const library = new Map(tracks.map(t => [t.id, t]));
  const seen = new Set<string>();
  return entries.map((input, index): Partial<SubmissionSong> => {
    let title: string, artist: string, category: Category, clip: Clip;
    if (input.trackId !== null) {
      const track = library.get(input.trackId);
      if (!track || track.archived || track.version !== input.version) {
        throw new ConflictException(`第 ${index + 1} 首歌曲已变更或下架，请刷新后重选`);
      }
      clip = track.clips.find(c => c.key === input.clip && !c.retired);
      if (!clip) throw new BadRequestException(`第 ${index + 1} 首歌曲的段落不可用`);
      title = track.title;
      artist = track.artist;
      category = track.styles[0] ?? 'unclassified';
    } else {
      title = input.manual.title;
      artist = input.manual.artist;
      category = input.manual.style;
      clip = {
        key: input.clip === 'instruction' ? 'text-' + digest(input.instruction.trim()) : input.clip,
        name: input.clip === 'hook' ? '副歌' : input.clip === 'full' ? '全曲' : '手写段落',
        caption: input.instruction, retired: false,
      };
    }
    const identity = trackIdentity(artist, title);
    if (seen.has(identity)) throw new BadRequestException('同一首歌只能选择一个段落，手填曲目也不能与所选库内曲目重复');
    seen.add(identity);
    return {
      song_id: input.trackId, song_name: title, artist_name: artist,
      category, original_category: category, clip_key: clip.key, clip_name: clip.name,
      clip_caption: clip.caption, clip_stamp: clipStamp(clip),
      reference: input.reference, note: input.note, sort_order: index,
    };
  });
}

export function entryDetails(rows: SubmissionSong[]) {
  return [...rows].sort((a, b) => a.sort_order - b.sort_order).map(row => ({
    id: row.id, song_id: row.song_id, song_name: row.song_name, artist_name: row.artist_name,
    category: row.category, original_category: row.original_category,
    clip: { key: row.clip_key, name: row.clip_name, caption: row.clip_caption },
    reference: row.reference, note: row.note,
  }));
}
