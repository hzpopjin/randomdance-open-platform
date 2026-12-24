import { Button, Empty, Pagination, Select, Spin } from 'antd';
import { CheckOutlined, PlusOutlined } from '@ant-design/icons';
import { browse } from '../../../services/songs';
import type { Track } from '../../../types/song';
import type { PickedSong } from '../../../utils/playlist';
import { CatalogControls, Preview, TrackName, useCatalog } from '../../../components/catalog/CatalogControls';

export default function Browser({ songs, onPick, onManual }: {
  songs: PickedSong[]; onPick: (track: Track, clip: string) => void; onManual: (style?: string) => void;
}) {
  const catalog = useCatalog(browse);
  const { params, update, rows, total, loading, error } = catalog;
  return <section className="music-panel">
    <div className="music-heading music-mobile-heading">
      <h2>选曲 <span>{total} 首</span></h2>
      <div className="quick-picks">
        {songs.length > 0 && <a className="picks-mobile" href="#selected-songs">清单 · {songs.length} ↓</a>}
        <Button onClick={() => onManual(params.style)} icon={<PlusOutlined />}>手填歌曲</Button>
      </div>
    </div>
    <CatalogControls {...catalog} />
    <Spin spinning={loading}>
      {rows.map(track => {
        const picked = songs.find(row => row.track?.id === track.id);
        const stale = picked && picked.track.version !== track.version;
        const clip = track.clips.find(c => c.key === picked?.clip) ?? track.clips.find(c => c.key === 'hook') ?? track.clips[0];
        return <div key={track.id} className={`catalog-track${picked ? ' picked' : ''}`}>
          <TrackName track={track} />
          <div className="catalog-actions">
            <Select aria-label={`${track.title}播放段落`} value={clip.key}
              onChange={value => onPick(track, value)}
              options={track.clips.map(c => ({ value: c.key, label: c.name, title: c.caption || c.name }))} />
            <Button type={picked && !stale ? 'text' : 'primary'} icon={picked && !stale ? <CheckOutlined /> : <PlusOutlined />}
              disabled={!!picked && !stale} onClick={() => onPick(track, clip.key)}>
              {stale ? '更新' : picked ? '已选' : '添加'}
            </Button>
            {(clip.caption || clip.preview) && <div className="catalog-caption">
              {clip.caption}{clip.preview && <Preview id={track.id} clipKey={clip.key} />}
            </div>}
          </div>
        </div>;
      })}
      {!loading && !rows.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={error || '没有匹配的曲目，可以手填歌曲'} />}
    </Spin>
    <Pagination size="small" current={params.page} total={total} pageSize={params.page_size}
      hideOnSinglePage showSizeChanger={false} onChange={page => update({ page })} />
  </section>;
}
