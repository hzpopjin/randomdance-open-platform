import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createFormFingerprint as digest } from '../../common/utils/form-deduplication.util';
import { fields, integer, items, option, text } from '../../common/utils/input';
import { Clip, SharedTerm, Song, STYLES } from './entities/song.entity';

export function fold(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]+/gu, '');
}

// Search is more forgiving than matching the identity of two titles, e.g. "A+" and "A".
export function trackIdentity(artist: string, title: string) {
  return digest([artist, title].map(s => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')));
}

export function terms(value: unknown): string[] {
  const aliases = items(value, '别名', 20).map(alias => text(alias, '别名', 80));
  if (aliases.some(alias => /[,，\t\n\r]/.test(alias))) throw new BadRequestException('请用独立条目填写别名，单项中不要包含逗号或换行');
  const keys = aliases.map(fold);
  if (keys.includes('') || new Set(keys).size !== keys.length) throw new BadRequestException('别名不能为空或重复');
  return aliases;
}

export const standardClips = (): Clip[] => [
  { key: 'full', name: '全曲', caption: '', retired: false },
  { key: 'hook', name: '副歌', caption: '', retired: false },
];

export function clipStamp(clip: Clip): string {
  return digest([clip.key, clip.name, clip.caption, clip.asset ?? '']);
}

export function checkVersion(version: unknown, expected: number) {
  if (integer(version, '版本', 0) !== expected) throw new ConflictException('内容已有变化，请刷新后再操作');
}

function makeClips(value: unknown, previous: Clip[]): Clip[] {
  const custom = previous.filter(clip => !['full', 'hook'].includes(clip.key));
  const remaining = new Map(custom.map(clip => [clip.key, clip]));
  const [full, hook] = ['full', 'hook'].map(key => previous.find(clip => clip.key === key));
  const next: Clip[] = [];
  const names = new Set([fold(full.name), fold(hook.name)]);
  for (const row of items(value, '自定义段落', 24)) {
    const data = fields(row, ['key', 'name', 'caption', 'retired']);
    const key = data.key === undefined ? undefined : text(data.key, '段落标识', 36);
    const current = remaining.get(key);
    if (key && !current) throw new BadRequestException('段落不属于该歌曲或重复');
    remaining.delete(key);
    const name = text(data.name, '段落名称', 64);
    if (!fold(name) || names.has(fold(name))) throw new BadRequestException('段落名称为空或重复');
    names.add(fold(name));
    const retired = data.retired === undefined ? current?.retired ?? false : data.retired;
    if (typeof retired !== 'boolean') throw new BadRequestException('归档状态无效');
    next.push({
      ...current, key: key || randomUUID(), name,
      caption: text(data.caption, '段落说明', 256, true), retired,
    });
  }
  if (remaining.size) throw new BadRequestException('请保留已有段落，可通过归档停用');
  // Keep the two fixed choices at either end in both the editor and the picker.
  return [full, ...next, hook];
}

export function parseTrack(value: unknown, previous?: Song): Partial<Song> {
  const data = fields(value, ['title', 'artist', 'topic', 'styles', 'aliases', 'extras', ...(previous ? ['version'] : [])]);
  if (previous) checkVersion(data.version, previous.version);
  const title = text(data.title, '歌曲名', 256);
  const artist = text(data.artist, '歌手', 128);
  const topic = text(data.topic, '关联词', 160, true);
  const aliases = terms(data.aliases ?? []);
  const styles = items(data.styles ?? [], '分类', 3).map(style => option(style, STYLES, '分类'));
  if (new Set(styles).size !== styles.length) throw new BadRequestException('分类不能重复');
  const clips = makeClips(data.extras ?? [], previous?.clips ?? standardClips());
  return {
    title, artist, topic, aliases, styles, clips,
    artistKey: digest(['artist', fold(artist) || artist]),
    topicKey: topic ? digest(['topic', fold(topic) || topic]) : '',
    searchable: [title, artist, topic, ...aliases].map(fold).join('\n'),
    identity: trackIdentity(artist, title),
  };
}

export function presentTrack(song: Song, admin: boolean, groups = new Map<string, SharedTerm>()) {
  const shared = (key: string) => {
    const group = groups.get(key);
    return { version: group?.version ?? 0, aliases: group?.aliases ?? [] };
  };
  return {
    id: song.id, title: song.title, artist: song.artist, topic: song.topic, styles: song.styles,
    version: song.version,
    clips: song.clips.filter(clip => admin || !clip.retired).map(clip => ({
      key: clip.key, name: clip.name, caption: clip.caption, preview: !!clip.asset,
      ...(admin ? { retired: clip.retired } : {}),
    })),
    ...(admin ? {
      archived: song.archived, aliases: song.aliases, artistGroup: shared(song.artistKey),
      topicGroup: song.topic ? shared(song.topicKey) : null,
    } : {}),
  };
}
