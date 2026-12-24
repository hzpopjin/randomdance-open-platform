import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThanOrEqual } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Session } from '../sessions/entities/session.entity';
import { RoadshowRegistration } from '../roadshow/entities/roadshow-registration.entity';
import { Submission } from '../submissions/entities/submission.entity';
import dayjs from 'dayjs';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/dashboard')
export class AdminDashboardController {
  constructor(
    @InjectRepository(User) private userRepo: Repository<User>,
    @InjectRepository(Session) private sessionRepo: Repository<Session>,
    @InjectRepository(RoadshowRegistration) private regRepo: Repository<RoadshowRegistration>,
    @InjectRepository(Submission) private subRepo: Repository<Submission>,
  ) {}

  @Get()
  async getStats() {
    const now = dayjs();
    const sevenDaysAgo = now.subtract(7, 'day').toDate();

    const [totalUsers, usersLast7Days, totalRegistrations, totalSubmissions, activeSessions, pendingRegs, pendingSubs] = await Promise.all([
      this.userRepo.count(),
      this.userRepo.createQueryBuilder('u').where('u.created_at >= :date', { date: sevenDaysAgo }).getCount(),
      this.regRepo.count(),
      this.subRepo.count(),
      this.sessionRepo.count({ where: { is_cancelled: false } }),
      this.regRepo.count({ where: { status: 0 } }),
      this.subRepo.count({ where: { status: 'pending' as any } }),
    ]);

    const trendStart = now.subtract(13, 'day').format('YYYY-MM-DD');
    const [regTrend, subTrend] = await Promise.all([
      this.regRepo.createQueryBuilder('r')
        .select(`DATE_FORMAT(r.created_at, '%Y-%m-%d')`, 'day')
        .addSelect('COUNT(*)', 'count')
        .where('r.created_at >= :start', { start: trendStart })
        .groupBy(`DATE_FORMAT(r.created_at, '%Y-%m-%d')`)
        .orderBy('day', 'ASC').getRawMany(),
      this.subRepo.createQueryBuilder('s')
        .select(`DATE_FORMAT(s.created_at, '%Y-%m-%d')`, 'day')
        .addSelect('COUNT(*)', 'count')
        .where('s.created_at >= :start', { start: trendStart })
        .groupBy(`DATE_FORMAT(s.created_at, '%Y-%m-%d')`)
        .orderBy('day', 'ASC').getRawMany(),
    ]);

    const regMap = new Map(regTrend.map((r: any) => [r.day, Number(r.count || 0)]));
    const subMap = new Map(subTrend.map((r: any) => [r.day, Number(r.count || 0)]));
    const trend = Array.from({ length: 14 }, (_, i) => {
      const day = now.subtract(13 - i, 'day').format('YYYY-MM-DD');
      return { date: day, registrations: regMap.get(day) || 0, submissions: subMap.get(day) || 0 };
    });

    const recentRegs = await this.regRepo.find({ relations: ['session', 'user'], order: { created_at: 'DESC' }, take: 3 });
    const recentSubs = await this.subRepo.find({ relations: ['session', 'user'], order: { created_at: 'DESC' }, take: 3 });
    const recentActivity = [
      ...recentRegs.map((r) => ({
        id: `reg-${r.id}`, type: 'registration' as const,
        title: r.song_name, description: r.session?.name || '',
        status: ['pending', 'approved', 'rejected'][r.status] as any,
        created_at: r.created_at,
      })),
      ...recentSubs.map((s) => ({
        id: `sub-${s.id}`, type: 'submission' as const,
        title: s.user?.nickname || `用户#${s.user_id}`,
        description: s.session?.name || '', status: s.status as any,
        created_at: s.created_at,
      })),
    ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 6);

    const upcomingSessions = await this.sessionRepo.find({
      select: { id: true, name: true, event_date: true, location: true }, where: { is_cancelled: false, event_date: MoreThanOrEqual(now.format('YYYY-MM-DD HH:mm:ss')) }, order: { event_date: 'ASC' }, take: 5,
    });

    return {
      summary: {
        total_users: totalUsers, users_last_7_days: usersLast7Days,
        total_registrations: totalRegistrations, registrations_last_7_days: trend.slice(-7).reduce((s, t) => s + t.registrations, 0),
        total_submissions: totalSubmissions, submissions_last_7_days: trend.slice(-7).reduce((s, t) => s + t.submissions, 0),
        active_sessions: activeSessions,
      },
      pending: { registrations: pendingRegs, submissions: pendingSubs },
      trend,
      upcoming_sessions: upcomingSessions,
      recent_activity: recentActivity,
      generated_at: new Date().toISOString(),
    };
  }
}
