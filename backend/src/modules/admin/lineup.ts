import { createFormFingerprint as digest } from '../../common/utils/form-deduplication.util';
import { clipStamp, trackIdentity } from '../songs/catalog';
import { Category, Song } from '../songs/entities/song.entity';
import { LineupChoice } from '../submissions/entities/lineup-choice.entity';
import { SubmissionSong } from '../submissions/entities/submission-song.entity';
import { Submission, SubmissionStatus } from '../submissions/entities/submission.entity';

interface Segment {
  key: string;
  name: string;
  caption: string;
  preview: boolean;
}

export interface LineupRow {
  group: string;
  trackId: number | null;
  title: string;
  artist: string;
  category: Category;
  count: number;
  votes: (Segment & { count: number; available: boolean })[];
  options: Segment[];
  state: 'automatic' | 'confirmed' | 'pending';
  reason: string;
  selected: Segment | null;
  token: string;
}

export function trackGroups(submissions: Submission[]) {
  const maps = new Map<string, number>();
  const rows = submissions.filter(s => s.status === SubmissionStatus.APPROVED)
    .flatMap(s => s.songs).sort((a, b) => a.id - b.id);
  for (const line of rows) {
    if (line.song_id) maps.set(trackIdentity(line.artist_name, line.song_name), line.song_id);
  }
  const groups = new Map<string, SubmissionSong[]>();
  for (const line of rows) {
    // A matching manual request adds a vote, never a second play slot.
    const identity = trackIdentity(line.artist_name, line.song_name);
    const track = line.song_id ?? maps.get(identity);
    const key = track ? digest(['catalog', track]) : digest(['manual', identity]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  return groups;
}

export function resolveGroup(eventId: number, group: string, lines: SubmissionSong[],
                             track: Song | undefined, decision?: LineupChoice) {
  const first = lines.find(line => line.song_id) ?? lines[0];
  const choices = new Map<string, Segment>();
  const stamps = new Map<string, string>();
  if (first.song_id) {
    if (track && !track.archived) for (const clip of track.clips) {
      if (clip.retired) continue;
      choices.set(clip.key, { key: clip.key, name: clip.name, caption: clip.caption, preview: !!clip.asset });
      stamps.set(clip.key, clipStamp(clip));
    }
  } else {
    for (const line of lines) {
      choices.set(line.clip_key, { key: line.clip_key, name: line.clip_name, caption: line.clip_caption, preview: false });
    }
  }

  const votes = new Map<string, LineupRow['votes'][number]>();
  for (const line of lines) {
    const current = choices.get(line.clip_key);
    const available = !!current && (!line.song_id || line.clip_stamp === stamps.get(line.clip_key));
    const key = digest([line.clip_key, line.clip_name, line.clip_caption, available]);
    const vote = votes.get(key) ?? {
      key: line.clip_key, name: line.clip_name, caption: line.clip_caption,
      preview: available && !!current.preview, count: 0, available,
    };
    vote.count++;
    votes.set(key, vote);
  }

  const basis = digest({
    eventId, group, version: track?.version ?? null,
    votes: lines.map(line => [line.id, line.category, line.clip_key, line.clip_stamp]),
    options: [...choices.keys()],
  });
  const token = digest([basis, decision?.version ?? 0]);
  const row: LineupRow = {
    group, trackId: first.song_id, title: first.song_name, artist: first.artist_name, category: first.category,
    count: lines.length, votes: [...votes.values()], options: [...choices.values()],
    state: 'pending', reason: '', selected: null, token,
  };
  if (!choices.size) {
    row.reason = '曲目已下架或无可用段落';
  } else if (!first.song_id && lines.some(line => line.category !== first.category)) {
    row.reason = '请先在投稿详情统一手填分类';
    row.options = [];
  } else if (decision?.basis === basis && choices.has(decision.choice)) {
    row.state = 'confirmed';
    row.selected = choices.get(decision.choice);
  } else if (!decision && votes.size === 1 && row.votes[0].available) {
    row.state = 'automatic';
    row.selected = choices.get(first.clip_key);
  } else {
    row.reason = decision ? '上次确认已失效，请重新选择' :
      row.votes.some(v => !v.available) ? '存在变更或不可用的段落' : '有不同的段落需求';
  }
  return { row, basis };
}

export function buildLineup(eventId: number, submissions: Submission[], tracks: Song[], decisions: LineupChoice[]) {
  const catalog = new Map(tracks.map(track => [track.id, track]));
  const existing = new Map(decisions.map(decision => [decision.group_key, decision]));
  return [...trackGroups(submissions)].map(([group, lines]) => {
    const id = lines.find(line => line.song_id)?.song_id;
    const resolved = resolveGroup(eventId, group, lines, catalog.get(id), existing.get(group));
    return { ...resolved, lines, version: existing.get(group)?.version ?? 0 };
  });
}
