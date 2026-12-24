import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateRegistrationDto } from './roadshow.controller';

const pipe = new ValidationPipe({ transform: true, whitelist: true });
const valid = {
  session_id: 1, song_name: 'QA song', artist_name: 'QA artist', group_name: 'QA group',
  song_format: 0, contact_phone: '13900000000', has_other_performance: 0,
  members: [{ member_name: 'QA member', position: '', sort_order: 0 }],
};
const parse = (members: unknown) => pipe.transform({ ...valid, members }, { type: 'body', metatype: CreateRegistrationDto });

test('registration requires at least one named member at the API boundary', async () => {
  for (const members of [[], undefined, [{ member_name: '', sort_order: 0 }], [{ member_name: '   ', sort_order: 0 }]]) {
    await assert.rejects(parse(members), BadRequestException);
  }
});

test('registration rejects member names exceeding the database field length', async () => {
  await assert.rejects(parse([{ member_name: 'x'.repeat(65), sort_order: 0 }]), BadRequestException);
});

test('registration accepts a valid single member and nested multi-member payload', async () => {
  assert.equal((await parse(valid.members)).members.length, 1);
  assert.equal((await parse([...valid.members, { member_name: '第二位', position: 'vocal', sort_order: 1 }])).members.length, 2);
});
