import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Submission } from './entities/submission.entity';
import { SubmissionSong } from './entities/submission-song.entity';
import { Session } from '../sessions/entities/session.entity';
import { Song } from '../songs/entities/song.entity';
import { createFormFingerprint, isUniqueConstraintError } from '../../common/utils/form-deduplication.util';
import { entryDetails, parseRequest, snapshots } from './entries';

@Injectable()
export class SubmissionService {
  constructor(
    @InjectRepository(Submission) private subRepo: Repository<Submission>,
    @InjectRepository(Session) private sessionRepo: Repository<Session>,
  ) {}

  async create(userId: number, body: unknown) {
    const { eventId, entries } = parseRequest(body);
    const session = await this.sessionRepo.findOne({ where: { id: eventId } });
    if (!session) throw new NotFoundException('场次不存在');
    if (session.is_cancelled) throw new ConflictException('该场次已取消');
    const where = { user_id: userId, session_id: eventId, form_fingerprint: createFormFingerprint(entries) };
    // A confirmed form can be retried even after a catalog edit.
    const existing = await this.subRepo.findOne({ where });
    if (existing) return { id: existing.id };

    try {
      return await this.subRepo.manager.transaction(async manager => {
        const active = await manager.getRepository(Session).findOne({
          where: { id: eventId }, lock: { mode: 'pessimistic_read' },
        });
        if (!active || active.is_cancelled) throw new ConflictException('该场次已取消');
        const ids = entries.flatMap(entry => entry.trackId ? [entry.trackId] : []);
        const tracks = ids.length ? await manager.getRepository(Song).find({
          where: { id: In(ids) }, order: { id: 'ASC' }, lock: { mode: 'pessimistic_read' },
        }) : [];
        const lines = snapshots(entries, tracks);
        const forms = manager.getRepository(Submission);
        const items = manager.getRepository(SubmissionSong);
        const saved = await forms.save(forms.create(where));
        await items.save(lines.map(line => items.create({ ...line, submission_id: saved.id })));
        return { id: saved.id };
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const concurrent = await this.subRepo.findOne({ where });
      if (!concurrent) throw error;
      return { id: concurrent.id };
    }
  }

  async findMine(userId: number, page = 1, page_size = 10) {
    const [list, total] = await this.subRepo.findAndCount({
      where: { user_id: userId }, relations: ['session', 'songs'],
      order: { id: 'DESC' }, skip: (page - 1) * page_size, take: page_size,
    });
    return {
      list: list.map(s => ({
        id: s.id, user_id: s.user_id, session_id: s.session_id,
        session_name: s.session.name, status: s.status, song_count: s.songs.length,
        review_comment: s.review_comment, created_at: s.created_at, updated_at: s.updated_at,
      })), total, page, page_size,
    };
  }

  async findById(id: number, userId: number) {
    const sub = await this.subRepo.findOne({ where: { id, user_id: userId }, relations: ['session', 'songs'] });
    if (!sub) throw new NotFoundException('投稿不存在');
    return {
      id: sub.id, user_id: sub.user_id, session_id: sub.session_id, session_name: sub.session.name,
      status: sub.status, review_comment: sub.review_comment, songs: entryDetails(sub.songs),
      created_at: sub.created_at, updated_at: sub.updated_at,
    };
  }
}
