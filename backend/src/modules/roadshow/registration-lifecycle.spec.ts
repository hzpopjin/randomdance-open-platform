import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoadshowService } from './roadshow.service';
import { SubmissionService } from '../submissions/submission.service';
import { RoadshowRegistration } from './entities/roadshow-registration.entity';
import { Submission } from '../submissions/entities/submission.entity';
import { Session } from '../sessions/entities/session.entity';
import { UserRole } from '../users/entities/user.entity';

// In-memory repositories exercise real service orchestration. They do not claim
// database locking, HTTP, or browser coverage; those require integration tests.
function fixture(kind: 'roadshow' | 'submission') {
  const rows: any[] = [];
  const children: any[] = [];
  const session = { id: 1, organizer_id: 10, is_cancelled: false, registration_end: new Date('2000-01-01') };
  const sessionRepo = { findOne: async () => session };
  const repo: any = {
    findOne: async ({ where }) => rows.find(row => Object.entries(where).every(([key, value]) => row[key] === value)) || null,
    create: input => ({ ...input }),
    save: async input => { const row = { ...input, id: rows.length + 1, session, songs: [], status: 0 }; rows.push(row); return row; },
  };
  const childRepo = { create: input => ({ ...input }), save: async items => { children.push(...items); return items; } };
  repo.manager = { transaction: async work => work({ getRepository: entity => entity === Session ? sessionRepo : entity === RoadshowRegistration || entity === Submission ? repo : childRepo }) };
  const service = kind === 'roadshow'
    ? new RoadshowService(repo, childRepo as any, sessionRepo as any)
    : new SubmissionService(repo, sessionRepo as any);
  const data = kind === 'roadshow' ? {
    session_id: 1, song_name: 'QA song', artist_name: 'QA artist', group_name: 'QA group',
    song_format: 0, contact_phone: '13900000000', has_other_performance: 0,
    members: [{ member_name: 'QA member', position: '', sort_order: 0 }],
  } : { eventId: 1, entries: [{ manual: { title: 'QA song', artist: 'QA artist', style: 'kpop' }, clip: 'hook' }] };
  return { service, data, rows, children, session };
}

for (const kind of ['roadshow', 'submission'] as const) {
  test(`${kind}: identical retries return the original result without duplicating children`, async () => {
    const { service, data, rows, children } = fixture(kind);
    const first = await service.create(20, data as any);
    const retry = await service.create(20, JSON.parse(JSON.stringify(data)));
    assert.deepEqual(retry, first);
    assert.equal(rows.length, 1);
    assert.equal(children.length, 1);
  });

  test(`${kind}: duplicate detection is scoped to participant identity`, async () => {
    const { service, data, rows, children } = fixture(kind);
    const first = await service.create(20, data as any);
    const second = await service.create(21, data as any);
    assert.notEqual(first.id, second.id);
    assert.equal(rows.length, 2);
    assert.equal(children.length, 2);
  });

  test(`${kind}: cancellation blocks submissions and restoration permits retry`, async () => {
    const { service, data, rows, session } = fixture(kind);
    session.is_cancelled = true;
    await assert.rejects(service.create(20, data as any), (error: any) => error.getStatus() === 409);
    assert.equal(rows.length, 0);
    session.is_cancelled = false;
    await service.create(20, data as any);
    assert.equal(rows.length, 1);
  });

  test(`${kind}: the registration deadline remains a soft reminder`, async () => {
    const { service, data, rows } = fixture(kind);
    await service.create(20, data as any);
    assert.equal(rows.length, 1);
  });

  test(`${kind}: participant detail reads cannot disclose another user's record`, async () => {
    const { service, data } = fixture(kind);
    const first = await service.create(20, data as any);
    await assert.rejects(service.findById(first.id, 21), (error: any) => error.getStatus() === 404);
    assert.equal((await service.findById(first.id, 20)).user_id, 20);
    if (service instanceof RoadshowService) {
      await assert.rejects(service.findById(first.id, 10, UserRole.ORGANIZER), (error: any) => error.getStatus() === 404);
    }
  });
}
