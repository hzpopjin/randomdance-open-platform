import type { SheetRow, Style } from '../types/song';

const codes: Record<string, Style> = { kpop: 'kpop', home: 'home', 宅舞: 'home', other: 'other', 其他: 'other' };
const split = (s: string) => s.split(/[,，]/).map(token => token.trim()).filter(Boolean);
export const parts = ['full', 'hook'] as const;
export type Part = typeof parts[number];
export const labels = { full: '全曲', hook: '副歌' };
export type Inputs = Record<Part, File[]>;

export function parseRows(raw: string): SheetRow[] {
  const rows = raw.split(/\r?\n/).filter(line => line.trim());
  if (/^歌名\t歌手(?:\t|$)/.test(rows[0])) rows.shift();
  if (!rows.length || rows.length > 200) throw new Error('请粘贴 1 至 200 行歌曲');
  return rows.map((line, index) => {
    const columns = line.split('\t').map(col => col.trim());
    const [title, artist, category = '', topic = '', aliases = '', full = '', hook = ''] = columns;
    if (columns.length > 7 || !title || !artist) throw new Error(`第 ${index + 1} 行需要歌名和歌手，最多 7 列`);
    for (const name of [full, hook]) {
      if (name && (name.length > 200 || /[/\\:\x00-\x1f]/.test(name) || !/\.(mp3|flac)$/i.test(name))) {
        throw new Error(`第 ${index + 1} 行请填 MP3 或 FLAC 文件名，不要填写目录`);
      }
    }
    const styles = split(category).map(style => {
      const code = codes[style.toLowerCase()];
      if (typeof code !== 'string') throw new Error(`第 ${index + 1} 行的分类无效，请填 KPOP、宅舞、其他或留空`);
      return code;
    });
    return { track: { title, artist, styles, topic, aliases: split(aliases) }, full, hook };
  });
}

export function pairFiles(rows: SheetRow[], inputs: Inputs) {
  const errors: string[] = [];
  const pairs: { index: number; part: Part; file: File }[] = [];
  for (const part of parts) {
    const files = new Map<string, File>();
    const used = new Set<string>();
    for (const file of inputs[part]) {
      const name = file.name.normalize();
      if (files.has(name)) errors.push(`${labels[part]}中有同名文件 ${name}`);
      if (!/\.(mp3|flac)$/i.test(name) || file.size > 30 * 1024 * 1024 || !file.size) errors.push(`${name} 格式或大小不符合要求`);
      files.set(name, file);
    }
    rows.forEach((row, index) => {
      const name = row[part].normalize();
      if (!name) return;
      const file = files.get(name);
      if (used.has(name)) errors.push(`${labels[part]}重复引用 ${name}`);
      if (!file) errors.push(`第 ${index + 1} 首缺少${labels[part]} ${name}`);
      else pairs.push({ index, part, file });
      used.add(name);
    });
    for (const name of files.keys()) {
      if (!used.has(name)) errors.push(`未匹配${labels[part]} ${name}`);
    }
  }
  return { errors, pairs };
}
