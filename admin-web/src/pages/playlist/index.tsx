import { useState } from 'react';
import { Alert, Button, Card, Popconfirm, Segmented, Space, Tag, message } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { archiveSong, downloadCatalog, library } from '../../services/songs';
import ResponsiveTable from '../../components/catalog/ResponsiveTable';
import { CatalogControls, TrackName, useCatalog } from '../../components/catalog/CatalogControls';
import type { ManagedTrack } from '../../types/song';
import { AliasEditor, TrackEditor } from './TrackEditor';
import AudioEditor from './AudioEditor';
import ImportTracks from './ImportTracks';

type Editor = { kind: 'edit' | 'topic' | 'artist' | 'audio'; track: ManagedTrack } | { kind: 'new' | 'import' };

export default function PlaylistPage() {
  const catalog = useCatalog(library, true);
  const [editor, setEditor] = useState<Editor>();
  const { params, update, rows, loading, total, refresh, error } = catalog;
  const close = (saved?: boolean) => {
    setEditor(undefined);
    if (saved) refresh();
  };
  const archive = async (track: ManagedTrack) => {
    try { await archiveSong(track); message.success(track.archived ? '已恢复' : '已归档'); refresh(); }
    catch (err) { message.error((err as Error).message); }
  };
  return <Card>
    <div className="music-heading">
      <h2>随舞曲库 <span>{total} 首</span></h2>
      <Space wrap>
        <Button onClick={() => downloadCatalog('active').catch(() => message.error('曲库导出失败'))}>下载曲库</Button>
        <Button onClick={() => setEditor({ kind: 'import' })}>批量添加</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({ kind: 'new' })}>添加曲目</Button>
      </Space>
    </div>
    <Segmented value={params.view} options={[{ label: '可选', value: 'active' }, { label: '已归档', value: 'archive' }]}
      onChange={(view: 'active' | 'archive') => update({ view })} style={{ marginBottom: 16 }} />
    <CatalogControls {...catalog} />
    {error && <Alert type="error" title={error} />}
    <ResponsiveTable<ManagedTrack> rowKey="id" size="middle" dataSource={rows} loading={loading} scroll={{ x: 800 }}
      pagination={{ pageSize: params.page_size, current: params.page, total, showSizeChanger: false, onChange: page => update({ page }) }}
      columns={[
        { title: '曲目与分类', width: '30%', render: (_, track) => <TrackName track={track} /> },
        { title: '别名', width: '26%', render: (_, track) => <div className="catalog-text">
          {track.aliases.length > 0 && <div>本曲 · {track.aliases.join('、')}</div>}
          {(['artist', 'topic'] as const).map(scope => {
            const group = scope === 'topic' ? track.topicGroup : track.artistGroup;
            return group && <div key={scope}>
              <Button type="link" size="small" onClick={() => setEditor({ kind: scope, track })}>
                {scope === 'artist' ? '歌手别名' : '关联词别名'}
              </Button>
              {group.aliases.join('、') || '—'}
            </div>;
          })}
        </div> },
        { title: '段落', render: (_, track) => <Space size={[0, 4]} wrap>
          {track.clips.map(clip => <Tag key={clip.key} color={clip.retired ? 'default' : clip.preview ? 'green' : 'blue'}
            title={clip.caption}>{clip.name}{clip.retired ? ' · 已归档' : clip.preview ? ' · 可试听' : ''}</Tag>)}
        </Space> },
        { title: '操作', width: 152, render: (_, track) => <Space wrap size={2}>
          <Button type="link" size="small" onClick={() => setEditor({ kind: 'edit', track })}>编辑</Button>
          {!track.archived && <Button type="link" size="small" onClick={() => setEditor({ kind: 'audio', track })}>音频</Button>}
          <Popconfirm title={track.archived ? '恢复此曲目？' : '归档后将退出可选曲库和待播清单，继续？'} onConfirm={() => archive(track)}>
            <Button type="link" size="small" danger={!track.archived}>{track.archived ? '恢复' : '归档'}</Button>
          </Popconfirm>
        </Space> },
      ]} />
    {(editor?.kind === 'edit' || editor?.kind === 'new') && <TrackEditor track={editor.kind === 'edit' ? editor.track : null} close={close} />}
    {editor?.kind === 'audio' && <AudioEditor track={editor.track} close={close} />}
    {editor?.kind === 'import' && <ImportTracks close={close} />}
    {(editor?.kind === 'artist' || editor?.kind === 'topic') && <AliasEditor scope={editor.kind} track={editor.track} close={close} />}
  </Card>;
}
