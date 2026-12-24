import { Controller, Get, Post, Put, Delete, Param, Query, Body, UseGuards, BadRequestException, ConflictException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { User, UserRole } from '../users/entities/user.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, QueryFailedError, Repository } from 'typeorm';
import { param } from '../../common/utils/input';
import { sessionInput } from '../sessions/session-input';
import { Session } from '../sessions/entities/session.entity';
import { RoadshowRegistration } from '../roadshow/entities/roadshow-registration.entity';
import { Submission } from '../submissions/entities/submission.entity';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { isOrganizer, isSuperAdmin, assertSessionOwned, ScopeUser } from '../../common/utils/organizer-scope';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(UserRole.ADMIN, UserRole.ORGANIZER)
@Controller('admin/sessions')
export class AdminSessionController {
  constructor(
    @InjectRepository(Session) private sessionRepo: Repository<Session>,
  ) {}

  @Get()
  async findAll(@Query() query: PaginationDto, @CurrentUser() user: ScopeUser) {
    const { page = 1, page_size = 10 } = query;
    const organizerScoped = isOrganizer(user);
    const whereClause = organizerScoped ? 'WHERE s.organizer_id = ?' : '';
    const params = organizerScoped
      ? [user.id, page_size, (page - 1) * page_size]
      : [page_size, (page - 1) * page_size];
    const rows = await this.sessionRepo.query(
      `SELECT s.*, o.organizer_name,
        (SELECT COUNT(*) FROM submissions WHERE session_id = s.id) as submission_count,
        (SELECT COUNT(*) FROM roadshow_registrations WHERE session_id = s.id) as registration_count
      FROM sessions s
      LEFT JOIN users o ON o.id = s.organizer_id
      ${whereClause}
      ORDER BY s.event_date DESC, s.id DESC LIMIT ? OFFSET ?`,
      params,
    );
    const total = organizerScoped
      ? await this.sessionRepo.count({ where: { organizer_id: user.id } })
      : await this.sessionRepo.count();
    return { list: rows, total, page, page_size };
  }

  private async owner(manager: EntityManager, actor: ScopeUser, requested?: number) {
    if (!isSuperAdmin(actor) || requested == null || requested === actor.id) return actor.id;
    const available = await manager.existsBy(User, {
      id: requested, status: 1, is_guest: 0, role: In([UserRole.ADMIN, UserRole.ORGANIZER]),
    });
    if (!available) throw new BadRequestException('请选择已启用的主办方');
    return requested;
  }

  @Post()
  async create(@Body() body: unknown, @CurrentUser() user: ScopeUser) {
    const data = sessionInput(body);
    data.organizer_id = await this.owner(this.sessionRepo.manager, user, data.organizer_id);
    return this.sessionRepo.save(this.sessionRepo.create(data));
  }

  private mutate<T>(id: string, user: ScopeUser, work: (manager: EntityManager, session: Session) => Promise<T>) {
    return this.sessionRepo.manager.transaction(async manager => {
      const session = await manager.findOne(Session, { where: { id: param(id) }, lock: { mode: 'pessimistic_write' } });
      assertSessionOwned(session, user);
      return work(manager, session);
    });
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: ScopeUser) {
    return this.mutate(id, user, async (manager, session) => {
      const data = sessionInput(body, session);
      data.organizer_id = await this.owner(manager, user, data.organizer_id ?? session.organizer_id);
      return manager.save(Object.assign(session, data));
    });
  }

  @Put(':id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: ScopeUser) { return this.setCancellation(id, true, user); }

  @Put(':id/restore')
  restore(@Param('id') id: string, @CurrentUser() user: ScopeUser) { return this.setCancellation(id, false, user); }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: ScopeUser) {
    return this.mutate(id, user, async (manager, session) => {
      const condition = { session_id: session.id };
      const registrations = await manager.countBy(RoadshowRegistration, condition);
      const requests = await manager.countBy(Submission, condition);
      if (registrations || requests) {
        throw new ConflictException(`该场次已有 ${registrations} 条路演报名和 ${requests} 条歌单投稿，无法删除`);
      }
      try {
        await manager.delete(Session, session.id);
      } catch (error) {
        if (error instanceof QueryFailedError) throw new ConflictException('该场次已产生关联数据，无法删除');
        throw error;
      }
      return { id: session.id, name: session.name };
    });
  }

  private setCancellation(id: string, isCancelled: boolean, user: ScopeUser) {
    return this.mutate(id, user, async (manager, session) => {
      session.is_cancelled = isCancelled;
      session.cancelled_at = isCancelled ? new Date() : null;
      return manager.save(session);
    });
  }
}
