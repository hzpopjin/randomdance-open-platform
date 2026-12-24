import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException,
  Param, Patch, Post, Query, StreamableFile, UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { DataSource, EntityManager, In } from 'typeorm';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipResponseWrap } from '../../common/decorators/skip-response-wrap.decorator';
import { fields, integer, items, option, param, text } from '../../common/utils/input';
import { applySessionScope, assertSessionOwned, ScopeUser } from '../../common/utils/organizer-scope';
import { Session } from '../sessions/entities/session.entity';
import { UserRole } from '../users/entities/user.entity';
import { CATEGORIES } from '../songs/entities/song.entity';
import { trackIdentity } from '../songs/catalog';
import { Submission, SubmissionStatus } from '../submissions/entities/submission.entity';
import { SubmissionSong } from '../submissions/entities/submission-song.entity';
import { entryDetails } from '../submissions/entries';
import { EXPORT_KINDS, SubmissionExportService } from './submission-export.service';
import { LineupService } from './lineup.service';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(UserRole.ADMIN, UserRole.ORGANIZER)
@Controller('desk')
export class AdminSubmissionController {
  constructor(private db: DataSource, private exports: SubmissionExportService, private lineup: LineupService) {}

  private scoped(actor: ScopeUser) {
    return applySessionScope(this.db.createQueryBuilder(Submission, 's')
      .innerJoinAndSelect('s.session', 'event')
      .leftJoinAndSelect('s.songs', 'songs'), actor, 'event');
  }

  @Get('requests')
  async list(@CurrentUser() actor: ScopeUser, @Query() query: unknown) {
    const args = fields(query, ['page', 'page_size', 'session_id', 'keyword', 'status']);
    const page = param(args.page ?? '1', '页码', 100000);
    const page_size = param(args.page_size ?? '10', '每页数量', 100);
    const qb = this.scoped(actor).innerJoin('s.user', 'u').addSelect(['u.id', 'u.nickname', 'u.username']);
    if (args.status) qb.andWhere('s.status = :status', { status: option(args.status, Object.values(SubmissionStatus), '状态') });
    if (args.session_id) qb.andWhere('s.session_id = :id', { id: param(args.session_id) });
    const keyword = text(args.keyword, '搜索词', 64, true);
    if (keyword) qb.andWhere('(LOCATE(:kw, u.username) > 0 OR LOCATE(:kw, u.nickname) > 0)', { kw: keyword });
    const [list, total] = await qb.orderBy('s.id', 'DESC').skip((page - 1) * page_size).take(page_size).getManyAndCount();
    return {
      list: list.map(s => ({
        id: s.id, user_id: s.user_id, user_nickname: s.user.nickname || s.user.username,
        username: s.user.username, session_id: s.session_id, session_name: s.session.name,
        status: s.status, review_comment: s.review_comment, song_count: s.songs.length,
        custom_song_count: s.songs.filter(song => !song.song_id).length,
        created_at: s.created_at, updated_at: s.updated_at,
      })), total, page, page_size,
    };
  }

  @Get('summary')
  async statistics(@CurrentUser() actor: ScopeUser, @Query('session_id') event?: string) {
    const qb = this.scoped(actor);
    if (event !== undefined) qb.andWhere('s.session_id = :eventId', { eventId: param(event) });
    const submissions = await qb.getMany();
    type Count = { artist_name: string; song_name: string; count: number };
    const catalog = new Map<string, Count>(), manual = new Map<string, Count>();
    const events = new Map<number, { session_name: string; count: number }>();
    for (const sub of submissions) {
      const stats = events.get(sub.session_id) ?? { session_name: sub.session.name, count: 0 };
      stats.count++;
      events.set(sub.session_id, stats);
      for (const song of sub.songs) {
        const key = trackIdentity(song.artist_name, song.song_name);
        const target = song.song_id ? catalog : manual;
        target.set(key, { artist_name: song.artist_name, song_name: song.song_name, count: (target.get(key)?.count || 0) + 1 });
      }
    }
    const rank = (counts: Map<string, Count>) => [...counts.values()].sort((a, b) => b.count - a.count);
    return {
      hot_songs: rank(catalog), custom_songs: rank(manual),
      session_stats: [...events.values()], total_submissions: submissions.length,
    };
  }

  @Get('requests/:id')
  async detail(@CurrentUser() actor: ScopeUser, @Param('id') id: string) {
    const s = await this.scoped(actor).innerJoin('s.user', 'u').addSelect(['u.id', 'u.nickname', 'u.username'])
      .andWhere('s.id = :id', { id: param(id) }).getOne();
    if (!s) throw new NotFoundException('投稿不存在');
    return {
      id: s.id, user_id: s.user_id, user_nickname: s.user.nickname || s.user.username,
      username: s.user.username, session_id: s.session_id, session_name: s.session.name,
      status: s.status, review_comment: s.review_comment,
      songs: entryDetails(s.songs), created_at: s.created_at, updated_at: s.updated_at,
    };
  }

  private ids(raw: unknown) {
    return [...new Set(items(raw, '投稿编号', 100, 1).map(id => integer(id, '投稿编号')))];
  }

  private mutate<T>(ids: number[], actor: ScopeUser, work: (manager: EntityManager) => Promise<T>) {
    return this.db.transaction(async manager => {
      const refs = await manager.find(Submission, { select: { id: true, session_id: true }, where: { id: In(ids) } });
      if (refs.length !== ids.length) throw new NotFoundException('投稿不存在');
      const events = [...new Set(refs.map(s => s.session_id))].sort((a, b) => a - b);
      for (const id of events) {
        const session = await manager.findOne(Session, { where: { id }, lock: { mode: 'pessimistic_write' } });
        assertSessionOwned(session, actor);
        if (session.is_cancelled) throw new ConflictException('该场次已取消');
      }
      const current = await manager.find(Submission, { where: { id: In(ids) }, lock: { mode: 'pessimistic_write' } });
      if (current.length !== ids.length || current.some(s => !events.includes(s.session_id))) {
        throw new ConflictException('投稿已变更，请刷新后重试');
      }
      return work(manager);
    });
  }

  @Post('reviews')
  review(@CurrentUser() actor: ScopeUser, @Body() body: unknown) {
    const data = fields(body, ['ids', 'status', 'review_comment']);
    const ids = this.ids(data.ids);
    const status = option(data.status, Object.values(SubmissionStatus), '审核状态');
    const review_comment = text(data.review_comment, '审核备注', 512, true) || null;
    return this.mutate(ids, actor, async manager => {
      const result = await manager.update(Submission, ids, { status, review_comment });
      return { affected: result.affected };
    });
  }

  @Delete('requests')
  remove(@CurrentUser() actor: ScopeUser, @Body() body: unknown) {
    const ids = this.ids(fields(body, ['ids']).ids);
    return this.mutate(ids, actor, async manager => ({ affected: (await manager.delete(Submission, ids)).affected }));
  }

  @Patch('requests/:id/entries/:entry')
  classify(@CurrentUser() actor: ScopeUser, @Param('id') id: string, @Param('entry') entry: string, @Body() body: unknown) {
    const submission_id = param(id);
    const category = option(fields(body, ['category']).category, CATEGORIES, '分类');
    return this.mutate([submission_id], actor, async manager => {
      const line = await manager.findOne(SubmissionSong, {
        where: { id: param(entry), submission_id }, lock: { mode: 'pessimistic_write' },
      });
      if (!line) throw new NotFoundException('曲目不存在');
      if (line.song_id) throw new BadRequestException('库内曲目按投稿时的曲库分类');
      if (category === 'kpop' && !line.artist_name) throw new BadRequestException('KPOP 需要歌手或组合');
      await manager.update(SubmissionSong, line.id, { category });
      return { id: line.id, category };
    });
  }

  @Get('events/:event/lineup')
  getLineup(@CurrentUser() actor: ScopeUser, @Param('event') event: string) {
    return this.lineup.get(param(event), actor);
  }

  @Patch('events/:event/lineup/:group')
  choose(@CurrentUser() actor: ScopeUser, @Param('event') event: string, @Param('group') group: string, @Body() body: unknown) {
    return this.lineup.confirm(param(event), group, body, actor);
  }

  @Get('events/:event/workbook')
  @SkipResponseWrap()
  async export(@CurrentUser() actor: ScopeUser, @Param('event') event: string, @Query('kind') kind?: string) {
    const result = await this.exports.build(param(event), option(kind ?? 'all', EXPORT_KINDS, '导出范围'), actor);
    return new StreamableFile(result.buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${result.filename}"`,
    });
  }
}
