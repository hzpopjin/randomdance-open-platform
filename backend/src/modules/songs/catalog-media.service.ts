import { BadRequestException, Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Response } from 'express';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { mkdir, open, realpath, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { UPLOAD_ROOT } from '../../common/constants/upload';
import { Song } from './entities/song.entity';
import { SongService } from './song.service';
import { checkVersion } from './catalog';

export function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return null;
  return { start, end };
}

function audioType(file?: Express.Multer.File) {
  if (!file || file.buffer.length < 4) throw new BadRequestException('未收到音频');
  const b = file.buffer;
  if (/\.mp3$/i.test(file.originalname) && (b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 0xe0) === 0xe0))) return 'mp3';
  if (/\.flac$/i.test(file.originalname) && b.toString('ascii', 0, 4) === 'fLaC') return 'flac';
  throw new BadRequestException('请上传 MP3 或 FLAC 文件');
}

const safeBasename = /^[a-f0-9-]{36}\.(mp3|flac)$/;

@Injectable()
export class CatalogMediaService {
  constructor(@InjectRepository(Song) private tracks: Repository<Song>, private catalog: SongService) {}

  private async directory() {
    const root = resolve(process.env.CATALOG_MEDIA_DIR || 'private-catalog');
    await mkdir(root, { recursive: true, mode: 0o700 });
    const directory = await realpath(root);
    const uploads = await realpath(UPLOAD_ROOT).catch(() => UPLOAD_ROOT);
    if (directory === uploads || directory.startsWith(uploads + sep)) throw new Error('曲库目录与公开目录重叠');
    return directory;
  }

  async replace(id: number, key: string, version: number, file: Express.Multer.File) {
    const asset = `${randomUUID()}.${audioType(file)}`;
    const directory = await this.directory();
    const path = join(directory, asset);
    await writeFile(path, file.buffer, { mode: 0o600, flag: 'wx' });
    let old: string | undefined;
    let updated: { id: number; version: number };
    try {
      updated = await this.catalog.change(id, track => {
        checkVersion(version, track.version);
        const clip = track.clips.find(c => c.key === key && !c.retired);
        if (!clip || track.archived) throw new NotFoundException('段落不可用');
        old = clip.asset;
        clip.asset = asset;
      });
    } catch (error) {
      await unlink(path).catch(() => undefined);
      throw error;
    }
    if (old && safeBasename.test(old)) await unlink(join(directory, old)).catch(() => undefined);
    return updated;
  }

  async read(id: number, key: string, range: string | undefined, res: Response) {
    const song = await this.tracks.findOneBy({ id, archived: false });
    const asset = song?.clips.find(c => c.key === key && !c.retired)?.asset;
    if (!asset || !safeBasename.test(asset)) throw new NotFoundException('暂无试听');
    const path = join(await this.directory(), asset);
    const handle = await open(path, 'r').catch(() => { throw new NotFoundException('暂无试听'); });
    const { size } = await handle.stat();
    const interval = range ? byteRange(range, size) : { start: 0, end: size - 1 };
    res.set({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    if (!interval) {
      await handle.close();
      res.status(416).set('Content-Range', `bytes */${size}`);
      return new StreamableFile(Buffer.alloc(0));
    }
    const { start, end } = interval;
    if (range) res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
    return new StreamableFile(handle.createReadStream({ start, end }), {
      type: asset.endsWith('.mp3') ? 'audio/mpeg' : 'audio/flac', length: end - start + 1,
    });
  }
}
