import { useState } from 'react';
import { Grid, Select, Table, Tag, message } from 'antd';
import { classify } from '../../services/submissions';
import type { SubmissionDetail, SubmissionSong } from '../../types/submission';
import type { Category } from '../../types/song';
import { CategoryTag } from './CatalogControls';
import { categories, categoryNames } from '../../utils/playlist';

export default function EntryTable({ data, onChange }: {
  data: SubmissionDetail; onChange?: (id: number, category: Category) => void;
}) {
  const [busy, setBusy] = useState<number>();
  const save = async (entry: SubmissionSong, category: Category) => {
    setBusy(entry.id);
    try {
      await classify(data.id, entry.id, category);
      onChange?.(entry.id, category);
      message.success('已更新手填分类');
    } catch (err) { message.error((err as Error).message); }
    finally { setBusy(undefined); }
  };
  const narrow = Grid.useBreakpoint().sm === false;
  if (narrow && !onChange) return <div className="entry-mobile">
    {data.songs.map(line => <article key={line.id}>
      <h4>{line.song_name}</h4>
      <div className="catalog-text"><CategoryTag value={line.category} />{!line.song_id && <Tag>手填</Tag>}{line.artist_name}</div>
      {line.category !== line.original_category && <div className="catalog-muted">原分类 · {categoryNames[line.original_category]}</div>}
      <div className="catalog-text"><strong>段落</strong><span>{line.clip.name}</span>{line.clip.caption && ' · ' + line.clip.caption}</div>
      {line.reference && <div className="catalog-text"><strong>参考</strong>{line.reference}</div>}
      {line.note && <div className="catalog-text"><strong>备注</strong><span>{line.note}</span></div>}
    </article>)}
  </div>;
  return <Table<SubmissionSong> size="small" pagination={false} dataSource={data.songs} rowKey="id" scroll={{ x: 610 }}
    columns={[
      { title: '曲目', width: 175, render: (_, line) => <div className="catalog-name">
        <strong>{line.song_name}</strong><div>{line.artist_name || '未填歌手'}</div>
        {!line.song_id && <Tag>手填</Tag>}
      </div> },
      { title: '分类', width: 122, render: (_, line) => <>
        {!line.song_id && onChange
          ? <Select aria-label="手填分类" style={{ width: 105 }} options={categories} value={line.category}
              loading={busy === line.id} disabled={!!busy} onChange={value => save(line, value)} />
          : <CategoryTag value={line.category} />}
        {line.category !== line.original_category && <div className="catalog-muted">原分类 · {categoryNames[line.original_category]}</div>}
      </> },
      { title: '投稿段落', width: 144, render: (_, line) => <div className="catalog-text">
        <span>{line.clip.name}</span><div className="catalog-muted">{line.clip.caption}</div>
      </div> },
      { title: '参考与备注', render: (_, line) => <div className="catalog-text">
        {line.reference || '—'}<div className="catalog-muted">{line.note}</div>
      </div> },
    ]} />;
}
