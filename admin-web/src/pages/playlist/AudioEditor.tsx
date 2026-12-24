import { useState } from 'react';
import { Button, Modal, Upload, message } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type { ManagedTrack } from '../../types/song';
import { uploadAudio } from '../../services/songs';
import { Preview } from '../../components/catalog/CatalogControls';

export default function AudioEditor({ track, close }: { track: ManagedTrack; close: (changed?: boolean) => void }) {
  const [files, setFiles] = useState<Record<string, File>>({});
  const [version, setVersion] = useState(track.version);
  const [saved, setSaved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const upload = async () => {
    setBusy(true);
    let current = version;
    try {
      for (const [key, file] of Object.entries(files)) {
        const response = await uploadAudio(track.id, current, key, file);
        current = response.data.version;
        setVersion(current);
        setSaved(previous => [...previous, key]);
        setFiles(previous => { const next = { ...previous }; delete next[key]; return next; });
      }
      message.success('已保存所选音频');
      close(true);
    } catch (error) {
      message.error((error as Error).message + '。已保存的段落会保留，可重新选择失败的文件。');
    } finally { setBusy(false); }
  };
  return <Modal open title={`段落音频 · ${track.title}`} onCancel={() => { if (!busy) close(!!saved.length); }}
    onOk={upload} confirmLoading={busy} okText="保存所选音频" okButtonProps={{ disabled: !Object.keys(files).length }}>
    <p>仅上传获授权的 MP3 或 FLAC，每个文件不超过 30 MB。各段落单独保存，未选择的音频保持不变。</p>
    {track.clips.filter(clip => !clip.retired).map(clip => <div className="audio-upload" key={clip.key}>
      <div className="catalog-name"><strong>{clip.name}</strong><div>{clip.caption}</div>
        {saved.includes(clip.key) && <span>已保存</span>}
        {(clip.preview || saved.includes(clip.key)) && <Preview key={version} id={track.id} clipKey={clip.key} />}
      </div>
      <Upload accept=".mp3,.flac" disabled={busy} fileList={files[clip.key] ? [{ uid: clip.key, name: files[clip.key].name }] : []}
        beforeUpload={file => {
          if (!/\.(mp3|flac)$/i.test(file.name) || file.size > 30 * 1024 * 1024) message.error('请选择 30 MB 以内的 MP3 或 FLAC');
          else setFiles(prev => ({ ...prev, [clip.key]: file }));
          return false;
        }}
        onRemove={() => setFiles(previous => { const next = { ...previous }; delete next[clip.key]; return next; })}>
        <Button icon={<UploadOutlined />} disabled={busy}>{clip.preview || saved.includes(clip.key) ? '替换文件' : '选择文件'}</Button>
      </Upload>
    </div>)}
  </Modal>;
}
