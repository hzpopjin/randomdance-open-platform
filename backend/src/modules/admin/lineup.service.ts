import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { fields, text } from '../../common/utils/input';
import { ScopeUser, assertSessionOwned } from '../../common/utils/organizer-scope';
import { Song } from '../songs/entities/song.entity';
import { Session } from '../sessions/entities/session.entity';
import { Submission } from '../submissions/entities/submission.entity';
import { LineupChoice } from '../submissions/entities/lineup-choice.entity';
import { buildLineup } from './lineup';

@Injectable()
export class LineupService {
  constructor(private db: DataSource) {}

  private async read(manager: EntityManager, eventId: number, actor: ScopeUser, writing = false) {
    const event = await manager.findOne(Session, {
      where: { id: eventId }, ...(writing ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    assertSessionOwned(event, actor);
    if (writing && event.is_cancelled) throw new ConflictException('场次已取消');
    const submissions = await manager.find(Submission, {
      where: { session_id: eventId }, relations: ['songs'], order: { id: 'ASC', songs: { sort_order: 'ASC' } },
    });
    const trackIds = [...new Set(submissions.flatMap(s => s.songs.map(line => line.song_id)).filter(Boolean))];
    const tracks = trackIds.length ? await manager.find(Song, {
      where: { id: In(trackIds) }, order: { id: 'ASC' },
      ...(writing ? { lock: { mode: 'pessimistic_read' as const } } : {}),
    }) : [];
    const choices = await manager.findBy(LineupChoice, { session_id: eventId });
    return { event, submissions, groups: buildLineup(eventId, submissions, tracks, choices) };
  }

  snapshot(eventId: number, actor: ScopeUser) {
    return this.db.transaction('REPEATABLE READ', manager => this.read(manager, eventId, actor));
  }

  async get(eventId: number, actor: ScopeUser) {
    const { event, groups } = await this.snapshot(eventId, actor);
    return { eventId, cancelled: event.is_cancelled, rows: groups.map(group => group.row) };
  }

  confirm(eventId: number, key: string, body: unknown, actor: ScopeUser) {
    const data = fields(body, ['token', 'choice']);
    const choice = text(data.choice, '最终段落', 80);
    const token = text(data.token, '修订凭据', 64);
    // Reviews and decisions take the same session lock before modifying the approved votes.
    return this.db.transaction(async manager => {
      const { groups } = await this.read(manager, eventId, actor, true);
      const item = groups.find(item => item.row.group === key);
      if (!item) throw new NotFoundException('该场次没有此曲目的已收录投稿');
      if (token !== item.row.token) throw new ConflictException('歌单已变化，请刷新后重新确认');
      if (!item.row.options.some(option => option.key === choice)) throw new ConflictException('该段落不可用');
      await manager.save(LineupChoice, {
        session_id: eventId, group_key: key, choice, basis: item.basis,
        version: item.version + 1, decided_by: actor.id,
      });
      return { group: key, choice };
    });
  }
}
