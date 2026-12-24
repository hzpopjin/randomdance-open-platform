import { useRef, useState } from 'react';
import { UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Modal, Space, Table, Tag, message } from 'antd';
import { commitRows, compareRows, downloadCatalog, readSheet, uploadAudio } from '../../services/songs';
import type { ImportPreview, SheetRow } from '../../types/song';
import { labels, pairFiles, parseRows, parts, type Inputs } from '../../utils/importTracks';

type Preview = ImportPreview & { rows: SheetRow[]; matches: ReturnType<typeof pairFiles> };

function FilePicker({ label, accept, disabled, multiple, onSelect }: {
  label: string; accept: string; disabled: boolean; multiple?: boolean; onSelect: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} type="file" hidden accept={accept} multiple={multiple} disabled={disabled}
      aria-label={label}
      onChange={event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        if (files.length) onSelect(files);
      }} />
    <Button icon={<UploadOutlined />} disabled={disabled} onClick={() => input.current?.click()}>{label}</Button>
  </>;
}

export default function ImportTracks({ close }: { close: (saved?: boolean) => void }) {
  const [raw, setRaw] = useState('');
  const [sheet, setSheet] = useState<File>();
  const [files, setFiles] = useState<Inputs>({ full: [], hook: [] });
  const [result, setResult] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const [committed, setCommitted] = useState(false);
  const duplicates = result?.preview.filter(row => row.duplicate).length;
  const invalidate = () => { setResult(undefined); setError(''); };
  const compare = async () => {
    setBusy(true);
    invalidate();
    try {
      const rows = sheet ? (await readSheet(sheet)).data.rows : parseRows(raw);
      const matches = pairFiles(rows, files);
      const preview = await compareRows(rows.map(row => row.track));
      setResult({ rows, matches, ...preview.data });
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!result || committed || busy) return;
    setBusy(true);
    const failed: string[] = [];
    try {
      const { data } = await commitRows(result.rows.map(row => row.track), result.stamp);
      setCommitted(true);
      const pairs = result.matches.pairs;
      for (const [i, task] of pairs.entries()) {
        setProgress(`已添加 ${data.added} 首，正在上传 ${i + 1} / ${pairs.length}`);
        const track = data.tracks[task.index];
        try {
          const saved = await uploadAudio(track.id, track.version, task.part, task.file);
          track.version = saved.data.version;
        } catch {
          failed.push(`${result.rows[task.index].track.title} · ${labels[task.part]} · ${task.file.name}`);
        }
      }
      if (failed.length) {
        setProgress(`已添加 ${data.added} 首，${failed.length} 个文件上传失败`);
        setError('请在曲库的「音频」中单独补传：' + failed.join('，'));
        return;
      }
      message.success(`已导入 ${data.added} 首歌曲、${pairs.length} 个音频`);
      close(true);
    } catch (err) { setError((err as Error).message); setResult(undefined); }
    finally { setBusy(false); }
  };
  return <Modal open width={720} title="批量添加曲目" onCancel={() => { if (!busy) close(committed); }}
    onOk={confirm} confirmLoading={busy} cancelText={committed ? '完成' : '取消'}
    okButtonProps={{ disabled: committed || !result || !!duplicates || !!result?.matches.errors.length }}
    okText="确认导入" maskClosable={false}>
    <div className="import-files">
      <p>先下载模板，填写最多 200 首歌曲。也可直接从 Excel 粘贴。已有曲目不会被覆盖。</p>
      <Space wrap>
        <Button onClick={() => downloadCatalog('blank').catch(() => message.error('下载失败'))}>下载模板</Button>
        <FilePicker label="选择 XLSX" accept=".xlsx" disabled={busy || committed} onSelect={([file]) => {
          setSheet(file);
          setRaw('');
          invalidate();
        }} />
      </Space>
      {sheet ? <div><Tag closable={!busy && !committed} onClose={() => { invalidate(); setSheet(undefined); }}>{sheet.name}</Tag></div>
        : <Input.TextArea rows={3} value={raw} disabled={busy || committed} maxLength={64000}
            placeholder={'歌名\t歌手\t分类\t关联词\t歌曲别名\t全曲文件名\t副歌文件名\n示例曲目\t示例组合\t宅舞\t示例系列\t示例简称'}
            onChange={e => { setRaw(e.target.value); invalidate(); }} />}
      <p>音频选填。按表内文件名匹配，每个 MP3 或 FLAC 不超过 30 MB。可分次追加，更换表格会保留文件。</p>
      {parts.map(part => <div key={part}>
        <FilePicker label={`追加${labels[part]}`} accept=".mp3,.flac" multiple disabled={busy || committed}
          onSelect={next => {
            setFiles(prev => ({ ...prev, [part]: [...prev[part], ...next] }));
            invalidate();
          }} />
        {files[part].map((file, i) => <Tag key={i} closable={!busy && !committed} onClose={() => {
          invalidate();
          setFiles(prev => ({ ...prev, [part]: prev[part].filter((_, index) => index !== i) }));
        }}>{file.name}</Tag>)}
      </div>)}
      <div><Button disabled={(!sheet && !raw.trim()) || busy || committed} onClick={compare}>开始比对</Button></div>
      {progress && <div aria-live="polite">{progress}</div>}
      {error && <Alert type="error" showIcon title={error} />}
      {result && !committed && <>
        <Alert type={duplicates || result.matches.errors.length ? 'warning' : 'success'} showIcon
          title={duplicates ? `有 ${duplicates} 行重复，请修改后重新比对` :
            `${result.rows.length} 首歌曲 · 已匹配 ${result.matches.pairs.length} 个文件`}
          description={result.matches.errors.length ? result.matches.errors.join('，') : undefined} />
        <Table size="small" rowKey="index" pagination={{ pageSize: 5 }}
          dataSource={result.preview.map((row, index) => ({ ...row, index }))}
          columns={[{ title: '歌名', dataIndex: 'title' }, { title: '歌手', dataIndex: 'artist' },
            { title: '结果', render: (_, row) => row.duplicate ? <Tag color="red">重复</Tag> : <Tag color="green">可添加</Tag> }]} />
      </>}
    </div>
  </Modal>;
}
