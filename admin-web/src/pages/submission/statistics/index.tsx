import { useEffect, useState } from 'react';
import { Alert, Button, Card, Col, Empty, Row, Select, Space, Table, Tag, message } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { chooseClip, exportSubmissions, getLineup, getSubmissionStatistics } from '../../../services/submissions';
import { getSessionOptions } from '../../../services/sessions';
import type { Session } from '../../../types/session';
import type { ExportKind, Lineup, LineupRow, SubmissionStatistics } from '../../../types/submission';
import ResponsiveTable from '../../../components/catalog/ResponsiveTable';
import { CategoryTag, Preview } from '../../../components/catalog/CatalogControls';

const status = { pending: '待确认', automatic: '自动采用', confirmed: '已确认' };
const exportLabels = { all: '全部', standard: '常规', home: '宅舞' };

function Decision({ event, row, disabled, refresh }: {
  event: number; row: LineupRow; disabled: boolean; refresh: () => void;
}) {
  const [choice, setChoice] = useState(row.selected?.key);
  const [saving, setSaving] = useState(false);
  const target = row.options.find(clip => clip.key === choice);
  const confirm = async () => {
    if (!choice || saving || disabled) return;
    setSaving(true);
    try {
      await chooseClip(event, row, choice);
      message.success('已确认最终段落');
    } catch (error) { message.error((error as Error).message); }
    finally { setSaving(false); refresh(); }
  };
  return <div className="catalog-text">
    <Tag color={row.selected ? 'green' : 'orange'}>{status[row.state]}</Tag>
    {row.selected?.name}{row.selected?.caption && ' · ' + row.selected.caption}
    {row.reason && <span>{row.reason}</span>}
    {!!row.options.length && !disabled && <div className="decision">
      <Select placeholder="选择段落" aria-label={`${row.title}最终段落`} value={choice} onChange={setChoice}
        options={row.options.map(c => ({ value: c.key, label: c.name + (c.caption ? ' · ' + c.caption : '') }))} />
      <Button size="small" type="primary" disabled={!choice || row.selected?.key === choice} loading={saving} onClick={confirm}>确认</Button>
    </div>}
    {target?.preview && row.trackId && <Preview id={row.trackId} clipKey={target.key} />}
  </div>;
}

export default function SubmissionStatisticsPage() {
  const [stats, setStats] = useState<SubmissionStatistics>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [event, setEvent] = useState<number>();
  const [filter, setFilter] = useState<LineupRow['state']>();
  const [lineup, setLineup] = useState<Lineup>();
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [download, setDownload] = useState<ExportKind>();
  const [error, setError] = useState('');
  const refresh = () => setReload(current => current + 1);

  useEffect(() => {
    let active = true;
    getSessionOptions().then(({ data }) => {
      if (active) setSessions(data.list);
    }).catch((error: Error) => message.error(error.message));
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setLineup(undefined);
    setStats(undefined);
    Promise.all([getSubmissionStatistics({ session_id: event }), event ? getLineup(event) : undefined])
      .then(([statistics, result]) => {
        if (!active) return;
        setStats(statistics.data);
        setLineup(result?.data);
      }).catch(error => { if (active) setError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [event, reload]);

  const save = async (kind: ExportKind) => {
    setDownload(kind);
    try {
      const file = await exportSubmissions(event, kind);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = `歌单-${event}-${exportLabels[kind]}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) { message.error((error as Error).message); }
    finally { setDownload(undefined); }
  };
  const columns = [
    { title: '歌曲名', dataIndex: 'song_name' }, { title: '歌手', dataIndex: 'artist_name' },
    { title: '投稿次数', dataIndex: 'count', width: 90 },
  ];
  const pending = lineup?.rows.filter(row => row.state === 'pending').length ?? 0;
  return <>
    <Card style={{ marginBottom: 18 }}>
      <div className="music-heading">
        <h2>歌单汇总与选段</h2>
        <Space wrap>
          <Select placeholder="选择场次" allowClear showSearch={{ optionFilterProp: 'label' }} style={{ width: 230 }} value={event}
            onChange={id => { setFilter(undefined); setEvent(id); }} options={sessions.map(s => ({ value: s.id, label: s.name + (s.is_cancelled ? '（已取消）' : '') }))} />
          {event && <Select placeholder="全部状态" allowClear aria-label="筛选选段状态" style={{ width: 132 }}
            value={filter} onChange={setFilter} options={Object.entries(status).map(([value, label]) => ({ value, label }))} />}
          <Button icon={<ReloadOutlined />} aria-label="刷新歌单" onClick={refresh} />
        </Space>
      </div>
      {error && <Alert showIcon type="error" title={error} />}
      {!event && !loading && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择场次后可确认播放段落和下载歌单" />}
      {event && lineup?.eventId === event && <div className="music-heading">
        <div>已收录 {lineup.rows.length} 首 · 待播 {lineup.rows.length - pending} 首 · <strong>待确认 {pending} 首</strong></div>
        <Space wrap>
          {(Object.keys(exportLabels) as ExportKind[]).map(kind => <Button key={kind} icon={<DownloadOutlined />}
            onClick={() => save(kind)} loading={download === kind} disabled={!!download}>导出{exportLabels[kind]}</Button>)}
        </Space>
      </div>}
       {event && <ResponsiveTable<LineupRow> key={`${event}-${filter}`} loading={loading}
        dataSource={lineup?.eventId === event ? lineup.rows.filter(row => !filter || row.state === filter) : []} rowKey="group"
        pagination={{ pageSize: 12 }} scroll={{ x: 760 }} columns={[
          { title: '曲目', width: '27%', render: (_, row) => <div className="catalog-name"><strong>{row.title}</strong>
            <div>{row.artist}</div><CategoryTag value={row.category} />{!row.trackId && <Tag>手填</Tag>}</div> },
          { title: '已收录需求', width: '32%', render: (_, row) => row.votes.map((vote, i) =>
            <div key={i} className="catalog-text">{vote.name}{vote.caption ? ' · ' + vote.caption : ''} × {vote.count}
              {!vote.available && <Tag color="orange">需重选</Tag>}</div>) },
          { title: '最终段落',
            render: (_, row) => <Decision key={row.token} event={event} row={row} disabled={lineup.cancelled} refresh={refresh} /> },
        ]} />}
    </Card>
    {stats && <Card title={`投稿统计 · ${stats.total_submissions} 单（含所有审核状态）`}>
      <Row gutter={[20, 14]}>
        {[['库内曲目', stats.hot_songs], ['手填曲目', stats.custom_songs]].map(([title, songs]) =>
          <Col key={String(title)} xs={24} lg={12}>
            <h3>{String(title)}</h3>
            <Table columns={columns} dataSource={songs as SubmissionStatistics['hot_songs']}
              rowKey={row => JSON.stringify([row.artist_name, row.song_name])} pagination={{ pageSize: 10 }} size="small" />
          </Col>)}
      </Row>
    </Card>}
  </>;
}
