import { Form, Input, Modal, Select, message } from 'antd';
import { useState } from 'react';
import { segmentTypes, styles, type PickedSong } from '../../../utils/playlist';
import { Preview } from '../../../components/catalog/CatalogControls';

export default function PickEditor({ initial, onClose, onSave }: {
  initial: PickedSong; onClose: () => void; onSave: (song: PickedSong) => string | void;
}) {
  const [song, setSong] = useState(initial);
  const patch = (data: Partial<PickedSong>) => setSong(current => ({ ...current, ...data }));
  const clip = song.track?.clips.find(c => c.key === song.clip);
  const save = () => {
    const error = onSave(song);
    if (error) message.warning(error);
  };
  return <Modal open title={song.track ? song.title : '手填歌曲'} onCancel={onClose}
    okText="保存到清单" onOk={save} maskClosable={false}>
    <Form layout="vertical" className="pick-editor">
      {!song.track && <>
        <Form.Item label="分类" required>
          <Select value={song.category} options={styles} onChange={category => patch({
            category, clip: category === 'home' ? 'instruction' : 'hook',
          })} />
        </Form.Item>
        <Form.Item label="歌曲名" required>
          <Input value={song.title} maxLength={256} placeholder="输入歌曲名" onChange={e => patch({ title: e.target.value })} />
        </Form.Item>
        <Form.Item label="歌手或组合" required={song.category === 'kpop'}>
          <Input value={song.artist} maxLength={128} placeholder={song.category === 'kpop' ? '请填写歌手或组合' : '选填'}
            onChange={e => patch({ artist: e.target.value })} />
        </Form.Item>
      </>}
      <Form.Item required label="播放段落">
        <Select value={song.clip} onChange={value => patch({ clip: value })}
          options={song.track ? song.track.clips.map(c => ({ value: c.key, label: c.name })) : [...segmentTypes]} />
        {clip?.caption && <div className="catalog-muted">{clip.caption}</div>}
        {clip?.preview && <Preview id={song.track.id} clipKey={clip.key} />}
      </Form.Item>
      {song.clip === 'instruction' && <Form.Item label="手写段落" required>
        <Input maxLength={256} value={song.instruction} placeholder="例如 01:10 至 01:45"
          onChange={e => patch({ instruction: e.target.value })} />
      </Form.Item>}
      <Form.Item label="参考">
        <Input maxLength={1024} value={song.reference} placeholder="可填 BV 号、分 P、链接或文字说明" onChange={e => patch({ reference: e.target.value })} />
      </Form.Item>
      <Form.Item label="备注">
        <Input.TextArea maxLength={512} showCount value={song.note} autoSize={{ minRows: 2, maxRows: 4 }}
          onChange={e => patch({ note: e.target.value })} />
      </Form.Item>
    </Form>
  </Modal>;
}
