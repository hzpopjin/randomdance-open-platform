import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTrack } from '../songs/catalog';
import { Song } from '../songs/entities/song.entity';
import { LineupChoice } from '../submissions/entities/lineup-choice.entity';
import { Submission, SubmissionStatus } from '../submissions/entities/submission.entity';
import { SubmissionSong } from '../submissions/entities/submission-song.entity';
import { parseRequest, snapshots } from '../submissions/entries';
import { buildLineup } from './lineup';
import { workbook } from './submission-export.service';
import { Session } from '../sessions/entities/session.entity';

const name = { title: '夜色', artist: 'A+' };
const track = Object.assign(new Song(), parseTrack({ ...name, styles: ['home', 'other'] }), { id: 2, version: 1 });
const library = { trackId: 2, version: 1, clip: 'hook' };
const manual = { manual: { ...name, style: 'kpop' }, clip: 'hook' };
function form(id: number, input: unknown, status = SubmissionStatus.APPROVED) {
  const { entries } = parseRequest({ eventId: 5, entries: [input] });
  const line = Object.assign(new SubmissionSong(), ...snapshots(entries, [track]), { id });
  return Object.assign(new Submission(), { id, status, songs: [line] });
}

test('an approved manual vote joins its matching library track even when it arrived first', () => {
  const submissions = [form(1, manual), form(2, library), form(3, library, SubmissionStatus.REJECTED),
    form(4, library, SubmissionStatus.PENDING)];
  const groups = buildLineup(5, submissions, [track], []);
  assert.equal(groups.length, 1);
  const { row } = groups[0];
  assert.equal(row.state, 'automatic');
  assert.equal(row.count, 2);
  assert.equal(row.category, 'home');
  assert.equal(row.selected.key, 'hook');
  const snapshot = { groups, submissions, event: new Session() };
  const wb = workbook(snapshot, 'home');
  assert.equal(wb.getWorksheet('待播清单').rowCount, 2);
  assert.equal(wb.getWorksheet('逐条投稿').getCell('D2').text, 'KPOP');
  assert.equal(wb.getWorksheet('逐条投稿').getCell('P2').text, '宅舞');
  assert.equal(workbook(snapshot, 'standard').getWorksheet('逐条投稿').rowCount, 1);
});

test('manual classifications must agree before deciding between different written segments', () => {
  const first = form(1, { ...manual, clip: 'instruction', instruction: '前半段' });
  const second = form(2, { ...manual, manual: { ...name, style: 'home' }, clip: 'instruction', instruction: '后半段' });
  const group = () => buildLineup(5, [first, second], [], [])[0];
  assert.equal(group().row.options.length, 0);
  first.songs[0].category = 'home';
  const { row, basis } = group();
  assert.equal(row.state, 'pending');
  assert.equal(row.options.length, 2);
  const decision = Object.assign(new LineupChoice(), { group_key: row.group, version: 1, choice: row.options[1].key, basis });
  const confirmed = buildLineup(5, [first, second], [], [decision])[0].row;
  assert.equal(confirmed.state, 'confirmed');
  assert.equal(confirmed.selected.caption, '后半段');
  assert.notEqual(confirmed.token, row.token);
});

test('an outdated confirmation is pending even after a prior conflict drops to a single vote', () => {
  const first = form(1, library);
  const second = form(2, { ...library, clip: 'full' });
  const { row, basis } = buildLineup(5, [first, second], [track], [])[0];
  const decision = Object.assign(new LineupChoice(), { group_key: row.group, choice: 'full', basis, version: 2 });
  const stale = buildLineup(5, [first], [track], [decision])[0].row;
  assert.equal(stale.state, 'pending');
  assert.equal(stale.selected, null);
  const replacement = Object.assign(new Song(), track, { version: 2, clips: track.clips.map(c => ({ ...c, asset: 'new.mp3' })) });
  const changed = buildLineup(5, [first], [replacement], [])[0].row;
  assert.equal(changed.state, 'pending');
  assert.equal(changed.votes[0].available, false);
});
