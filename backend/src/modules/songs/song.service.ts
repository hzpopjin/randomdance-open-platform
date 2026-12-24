import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { fields, items, option, param, text } from '../../common/utils/input';
import { createFormFingerprint, isUniqueConstraintError } from '../../common/utils/form-deduplication.util';
import { CATEGORIES, SharedTerm, Song } from './entities/song.entity';
import { catalogWorkbook } from './catalog-workbook';
import { checkVersion, fold, parseTrack, presentTrack, terms } from './catalog';

function rethrowConflict(error: unknown): never {
  if (isUniqueConstraintError(error)) throw new ConflictException('曲目已存在或内容已更改，请刷新后再操作');
  throw error;
}

@Injectable()
export class SongService {
  constructor(@InjectRepository(Song) private tracks: Repository<Song>) {}

  async list(query: unknown, admin = false) {
    const args = fields(query, ['q', 'style', 'artist', 'order', 'page', 'page_size', ...(admin ? ['view'] : [])]);
    const page = param(args.page ?? '1', '页码', 100000);
    const page_size = param(args.page_size ?? '20', '每页数量', 100);
    const order = option(args.order ?? 'recent', ['recent', 'artist', 'title', 'style'] as const, '排序方式');
    const view = option(args.view ?? 'active', ['active', 'archive'] as const, '列表');
    const qb = this.tracks.createQueryBuilder('t').where('t.archived = :archived', { archived: view === 'archive' });
    const q = fold(text(args.q, '搜索词', 160, true));
    if (q) {
      qb.leftJoin(SharedTerm, 'a', 'a.groupKey = t.artistKey')
        .leftJoin(SharedTerm, 'k', 'k.groupKey = t.topicKey')
        .andWhere('(LOCATE(:q, t.searchable) > 0 OR LOCATE(:q, a.searchable) > 0 OR LOCATE(:q, k.searchable) > 0)', { q });
    }
    if (args.artist !== undefined) qb.andWhere('t.artist = :artist', { artist: text(args.artist, '歌手', 128) });
    if (args.style !== undefined) {
      const style = option(args.style, CATEGORIES, '分类');
      if (style === 'unclassified') qb.andWhere('JSON_LENGTH(t.styles) = 0');
      else qb.andWhere('JSON_CONTAINS(t.styles, :style) = 1', { style: JSON.stringify(style) });
    }
    if (order === 'style') qb.orderBy("JSON_UNQUOTE(JSON_EXTRACT(t.styles, '$[0]'))", 'ASC');
    if (order === 'title' || order === 'artist') qb.orderBy(`t.${order}`, 'ASC');
    // groupKey is unique. These joins cannot duplicate track rows.
    const total = await qb.getCount();
    const tracks = await qb.addOrderBy('t.id', 'DESC').offset((page - 1) * page_size).limit(page_size).getMany();
    const groups = new Map<string, SharedTerm>();
    if (admin && tracks.length) {
      const keys = new Set(tracks.flatMap(track => [track.artistKey, track.topicKey]).filter(Boolean));
      const rows = await this.tracks.manager.findBy(SharedTerm, { groupKey: In([...keys]) });
      for (const row of rows) groups.set(row.groupKey, row);
    }
    return { list: tracks.map(song => presentTrack(song, admin, groups)), total, page, page_size };
  }

  async artists() {
    const rows = await this.tracks.createQueryBuilder('t').select('t.artist', 'artist')
      .where('t.archived = 0').distinct(true).orderBy('t.artist').getRawMany();
    return rows.map(row => row.artist as string);
  }

  async workbook(blank: boolean) {
    const tracks = blank ? [] : await this.tracks.find({
      select: { title: true, artist: true, styles: true, topic: true, aliases: true },
      where: { archived: false }, order: { id: 'ASC' },
    });
    return catalogWorkbook(tracks);
  }

  async create(value: unknown) {
    const track = this.tracks.create(parseTrack(value));
    try {
      const saved = await this.tracks.save(track);
      return { id: saved.id, version: saved.version };
    } catch (error) { rethrowConflict(error); }
  }

  // Both the preview and the commit recompute conflicts. An import only adds
  // new tracks. It cannot silently replace aliases, clips, or archived entries.
  async importBatch(body: unknown) {
    const data = fields(body, ['rows', 'confirm']);
    const tracks = items(data.rows, '导入行', 200, 1).map(row => parseTrack(fields(row, ['title', 'artist', 'topic', 'styles', 'aliases'])));
    const keys = tracks.map(t => t.identity);
    const existing = await this.tracks.find({ select: { identity: true }, where: { identity: In(keys) } });
    const seen = new Set(existing.map(row => row.identity));
    const preview = tracks.map(row => {
      const duplicate = seen.has(row.identity);
      seen.add(row.identity);
      return { title: row.title, artist: row.artist, duplicate };
    });
    const stamp = createFormFingerprint({ tracks, preview });
    if (data.confirm === undefined) return { stamp, preview };
    if (data.confirm !== stamp) throw new ConflictException('清单已变化，请重新比对');
    if (preview.some(item => item.duplicate)) throw new ConflictException('清单有重复歌曲，请先处理');
    try {
      return await this.tracks.manager.transaction(async manager => {
        await manager.insert(Song, tracks);
        const inserted = await manager.find(Song, {
          select: { id: true, identity: true, version: true }, where: { identity: In(keys) },
        });
        const byKey = new Map(inserted.map(t => [t.identity, { id: t.id, version: t.version }]));
        return { added: tracks.length, tracks: keys.map(key => byKey.get(key)) };
      });
    } catch (error) { rethrowConflict(error); }
  }

  async locked(manager: EntityManager, id: number) {
    const track = await manager.findOne(Song, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!track) throw new NotFoundException('曲目不存在');
    return track;
  }

  async change(id: number, edit: (track: Song) => void) {
    try {
      return await this.tracks.manager.transaction(async manager => {
        const track = await this.locked(manager, id);
        edit(track);
        track.version++;
        await manager.save(track);
        return { id, version: track.version };
      });
    } catch (error) { rethrowConflict(error); }
  }

  update(id: number, body: unknown) {
    return this.change(id, track => { Object.assign(track, parseTrack(body, track)); });
  }

  archive(id: number, body: unknown) {
    const data = fields(body, ['version', 'archived']);
    return this.change(id, track => {
      checkVersion(data.version, track.version);
      if (typeof data.archived !== 'boolean') throw new BadRequestException('归档状态无效');
      track.archived = data.archived;
    });
  }

  async reviseTerms(id: number, body: unknown) {
    const data = fields(body, ['scope', 'trackVersion', 'version', 'aliases']);
    const scope = option(data.scope, ['topic', 'artist'] as const, '共享范围');
    const aliases = terms(data.aliases);
    try {
      return await this.tracks.manager.transaction(async manager => {
        const track = await this.locked(manager, id);
        checkVersion(data.trackVersion, track.version);
        const groupKey = scope === 'artist' ? track.artistKey : track.topicKey;
        if (!groupKey) throw new BadRequestException('请先填写关联词');
        const group = await manager.findOne(SharedTerm, { where: { groupKey }, lock: { mode: 'pessimistic_write' } });
        checkVersion(data.version, group?.version ?? 0);
        const version = (group?.version ?? 0) + 1;
        await manager.save(SharedTerm, { ...group, groupKey, aliases, version, searchable: aliases.map(fold).join('\n') });
        return { version };
      });
    } catch (error) { rethrowConflict(error); }
  }
}
