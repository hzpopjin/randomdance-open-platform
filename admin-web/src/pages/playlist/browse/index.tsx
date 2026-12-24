import { useEffect, useState } from 'react';
import { Button, Select, message } from 'antd';
import { CloseOutlined, EditOutlined, FileTextOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { getAvailableSessions, getOrganizers } from '../../../services/registration';
import { submitSubmission } from '../../../services/user-submissions';
import { categoryNames, pickTrack, segmentTypes, toEntry, validateSelection, type PickedSong } from '../../../utils/playlist';
import type { Track } from '../../../types/song';
import Browser from './Browser';
import PickEditor from './PickEditor';

export default function PlaylistBrowsePage() {
  const navigate = useNavigate();
  const [songs, setSongs] = useState<PickedSong[]>([]);
  const [editing, setEditing] = useState<PickedSong>();
  const [organizers, setOrganizers] = useState<{ id: number; name: string }[]>([]);
  const [organizerId, setOrganizerId] = useState<number>();
  const [sessions, setSessions] = useState<{ id: number; name: string; event_date: string }[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [eventId, setEventId] = useState<number>();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    getOrganizers().then(({ data }) => {
      if (!active) return;
      setOrganizers(data.list);
      if (data.list.length === 1) setOrganizerId(data.list[0].id);
    }).catch(() => { if (active) message.error('主办方加载失败，请刷新重试'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setEventId(undefined);
    setSessions([]);
    setSessionsLoading(organizerId != null);
    if (organizerId == null) return;
    getAvailableSessions(organizerId)
      .then(({ data }) => { if (!cancelled) setSessions(data.list); })
      .catch(() => { if (!cancelled) message.error('场次加载失败，请重新选择主办方'); })
      .finally(() => { if (!cancelled) setSessionsLoading(false); });
    return () => { cancelled = true; };
  }, [organizerId]);

  function save(next: PickedSong[]) {
    const error = validateSelection(next);
    if (error) return error;
    setSongs(next);
    setEditing(undefined);
  }
  const pick = (track: Track, clip: string) => {
    const error = save(pickTrack(songs, track, clip));
    if (error) message.warning(error);
  };
  const manual = (style?: string) => {
    const category = style === 'home' || style === 'other' ? style : 'kpop';
    setEditing({
      key: crypto.randomUUID(), title: '', artist: '', category, clip: category === 'home' ? 'instruction' : 'hook',
      instruction: '', reference: '', note: '',
    });
  };
  const submit = async () => {
    if (!eventId || !sessions.some(s => s.id === eventId) || submitting) return;
    const error = validateSelection(songs);
    if (error) { message.warning(error); return; }
    setSubmitting(true);
    try {
      const result = await submitSubmission({ eventId, entries: songs.map(toEntry) });
      message.success('投稿成功');
      navigate(`/playlist/detail/${result.data.id}`);
    } catch (error) { message.error((error as Error).message || '投稿失败'); }
    finally { setSubmitting(false); }
  };

  return <main className="rd-page-shell playlist-page">
    <div className="rd-container">
      <div className="music-heading">
        <h1>随舞歌单投稿</h1>
        <Button type="text" icon={<FileTextOutlined />} onClick={() => navigate('/playlist/mine')}>我的投稿</Button>
      </div>
      <div className="music-panel event-selector">
        <label>主办方
          <Select placeholder="请先选择主办方" value={organizerId} onChange={setOrganizerId} disabled={submitting}
            options={organizers.map(o => ({ value: o.id, label: o.name }))} />
        </label>
        <label>活动场次
          <Select placeholder="请选择场次" value={eventId} onChange={setEventId}
            loading={sessionsLoading} disabled={!organizerId || sessionsLoading || submitting}
            notFoundContent="暂无可投稿场次"
            options={sessions.map(s => ({ value: s.id, label: `${s.name} · ${s.event_date.slice(0, 10)}` }))} />
        </label>
      </div>
      <div className="playlist-grid">
        <Browser songs={songs} onPick={pick} onManual={manual} />
        <aside className="music-panel playlist-picks" id="selected-songs">
          <div className="music-heading"><h2>已选歌曲 <span>{songs.length} / 50</span></h2></div>
          {!songs.length && <p>从曲库添加或手填歌曲。每首歌可选一个播放段落。</p>}
          <ol>{songs.map(song => {
            const clip = song.track?.clips.find(c => c.key === song.clip);
            return <li key={song.key}>
              <div className="catalog-name"><strong>{song.title}</strong>
                <div>{song.artist && song.artist + ' · '}{categoryNames[song.category]}</div>
              </div>
              <div>
                <Button size="small" type="text" aria-label={`编辑${song.title}`} icon={<EditOutlined />} onClick={() => setEditing(song)} />
                <Button size="small" type="text" aria-label={`移除${song.title}`} icon={<CloseOutlined />}
                  onClick={() => setSongs(current => current.filter(item => item.key !== song.key))} />
              </div>
              <button className="pick-caption" onClick={() => setEditing(song)}>
                {clip?.name ?? segmentTypes.find(c => c.value === song.clip)?.label}
                {song.instruction && ' · ' + song.instruction}
                {(song.reference || song.note) ? ' · 已附说明' : ' · 添加参考或备注'}
              </button>
            </li>;
          })}</ol>
          <Button block type="primary" size="large" disabled={!eventId || !songs.length || sessionsLoading}
            onClick={submit} loading={submitting}>提交投稿{songs.length ? `（${songs.length} 首）` : ''}</Button>
        </aside>
      </div>
    </div>
    {editing && <PickEditor initial={editing} onClose={() => setEditing(undefined)} onSave={song =>
      save(songs.some(row => row.key === song.key) ? songs.map(row => row.key === song.key ? song : row) : [...songs, song])} />}
  </main>;
}
