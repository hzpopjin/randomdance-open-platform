import { useEffect, useRef, useState } from 'react';
import { Button, Input, Select, Tag, message } from 'antd';
import { PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { getArtists, previewAudio } from '../../services/songs';
import { categories, categoryNames } from '../../utils/playlist';
import type { Category, CatalogQuery, Track } from '../../types/song';
import type { ApiResponse, PaginatedData } from '../../types/api';

export function useCatalog<T extends Track>(
  load: (params: CatalogQuery) => Promise<ApiResponse<PaginatedData<T>>>, managed = false,
) {
  const [params, setParams] = useState<CatalogQuery>({
    page: 1, page_size: 12, order: 'recent', ...(managed ? { view: 'active' as const } : {}),
  });
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    load(params).then(({ data }) => {
      if (!active) return;
      if (!data.list.length && data.total && params.page > 1) {
        setParams(current => ({ ...current, page: 1 }));
        return;
      }
      setRows(data.list);
      setTotal(data.total);
    }).catch(error => {
      if (!active) return;
      setRows([]);
      setTotal(0);
      setError(error.message || '曲库加载失败');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params, reload, load]);

  const update = (value: Partial<CatalogQuery>) => setParams(prev => ({ ...prev, page: 1, ...value }));
  return { params, update, rows, total, error, loading, refresh: () => setReload(n => n + 1) };
}

export function CatalogControls({ params, update, refresh }: {
  params: CatalogQuery; update: (params: Partial<CatalogQuery>) => void; refresh: () => void;
}) {
  const [artists, setArtists] = useState<string[]>([]);
  useEffect(() => {
    if (!params.view) getArtists().then(res => setArtists(res.data)).catch(() => setArtists([]));
  }, [params.view]);
  return <div className="catalog-controls">
    <Input.Search allowClear aria-label="搜索曲库" placeholder="歌名、歌手、关联词或别名"
      maxLength={160} onSearch={value => update({ q: value.trim() || undefined })} />
    <Select allowClear aria-label="分类" placeholder="分类" options={categories}
      value={params.style} onChange={style => update({ style })} />
    {!params.view && <Select showSearch allowClear placeholder="歌手" aria-label="歌手"
      value={params.artist} options={artists.map(name => ({ value: name, label: name }))}
      onChange={artist => update({ artist })} />}
    <Select aria-label="曲库排序" value={params.order} onChange={order => update({ order })}
      options={[{ value: 'recent', label: '最新收录' }, { value: 'artist', label: '按歌手' },
        { value: 'title', label: '按歌名' }, { value: 'style', label: '按分类' }]} />
    <Button aria-label="刷新曲库" title="刷新曲库" icon={<ReloadOutlined />} onClick={refresh} />
  </div>;
}

export function CategoryTag({ value }: { value: Category }) {
  return <Tag color={({ kpop: 'blue', home: 'purple', other: 'cyan', unclassified: 'default' })[value]}>{categoryNames[value]}</Tag>;
}

export function TrackName({ track }: { track: Track }) {
  return <div className="catalog-name">
    <strong>{track.title}</strong>
    <div>{track.artist}{track.topic && <span> · {track.topic}</span>}</div>
    <div>{(track.styles.length ? track.styles : ['unclassified' as const]).map(style => <CategoryTag key={style} value={style} />)}</div>
  </div>;
}

export function Preview({ id, clipKey }: { id: number; clipKey: string }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    setUrl(undefined);
    setBusy(false);
    return () => { abort.current?.abort(); };
  }, [id, clipKey]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const load = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    try {
      const blob = await previewAudio(id, clipKey, controller.signal);
      if (!controller.signal.aborted) setUrl(URL.createObjectURL(blob));
    } catch {
      if (!controller.signal.aborted) message.error('无法加载试听，请刷新曲库后重试');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  if (url) return <audio controls autoPlay controlsList="nodownload" src={url} className="catalog-player" />;
  return <Button icon={<PlayCircleOutlined />} type="text" size="small" loading={busy} onClick={load}>试听</Button>;
}
