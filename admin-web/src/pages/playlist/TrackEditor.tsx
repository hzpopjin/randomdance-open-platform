import { useState } from 'react';
import { Button, Form, Input, Modal, Select, Switch, message } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { createSong, updateAliases, updateSong } from '../../services/songs';
import { styles } from '../../utils/playlist';
import type { ManagedTrack, TrackDraft } from '../../types/song';

type Props = { track: ManagedTrack | null; close: (saved?: boolean) => void };

export function TrackEditor({ track, close }: Props) {
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<TrackDraft>();
  const save = async (values: TrackDraft) => {
    if (busy) return;
    setBusy(true);
    try {
      if (track) await updateSong(track, values);
      else await createSong(values);
      message.success(track ? '已更新曲目' : '已添加曲目');
      close(true);
    } catch (error) { message.error((error as Error).message); }
    finally { setBusy(false); }
  };
  const initial: TrackDraft = track ? {
    title: track.title, artist: track.artist, topic: track.topic, styles: track.styles, aliases: track.aliases,
    extras: track.clips.filter(clip => !['full', 'hook'].includes(clip.key))
      .map(({ key, name, caption, retired }) => ({ key, name, caption, retired })),
  } : { title: '', artist: '', styles: [], extras: [] };
  return <Modal open title={track ? '编辑曲目与段落' : '添加曲目'} width={670} okText="保存"
    confirmLoading={busy} onOk={() => form.submit()} onCancel={() => close()} maskClosable={false}>
    <Form layout="vertical" form={form} onFinish={save} initialValues={initial}>
      <div className="catalog-fields">
        <Form.Item name="title" label="歌名" rules={[{ required: true, whitespace: true }]}><Input maxLength={256} /></Form.Item>
        <Form.Item name="artist" label="歌手或组合" rules={[{ required: true, whitespace: true }]}><Input maxLength={128} /></Form.Item>
        <Form.Item name="topic" label="关联词"><Input maxLength={160} placeholder="作品或系列名称" /></Form.Item>
        <Form.Item name="styles" label="分类" extra="第一个分类决定投稿归组">
          <Select mode="multiple" options={styles} placeholder="未分类" allowClear />
        </Form.Item>
      </div>
      <Form.Item name="aliases" label="歌曲别名">
        <Select mode="tags" allowClear maxCount={20} tokenSeparators={['，', ',']} placeholder="按回车添加，只用于本曲" />
      </Form.Item>
      <div className="music-heading"><h3>自定义段落</h3><span className="catalog-muted">默认保留全曲和副歌</span></div>
      <Form.List name="extras">
        {(fields, { add, remove }) => <>
          {fields.map(({ key, name }) => {
            const saved = !!form.getFieldValue(['extras', name, 'key']);
            return <div key={key} className="clip-fields">
              {saved && <Form.Item hidden name={[name, 'key']}><Input /></Form.Item>}
              <Form.Item name={[name, 'name']} rules={[{ required: true, whitespace: true, message: '请填写名称' }]}>
                <Input placeholder="段落名称" maxLength={64} />
              </Form.Item>
              <Form.Item name={[name, 'caption']}><Input placeholder="说明或时间范围" maxLength={256} /></Form.Item>
              {saved
                ? <Form.Item name={[name, 'retired']} valuePropName="checked"><Switch checkedChildren="已归档" unCheckedChildren="可选" /></Form.Item>
                : <Button aria-label="移除未保存段落" icon={<DeleteOutlined />} onClick={() => remove(name)} />}
            </div>;
          })}
          <Button icon={<PlusOutlined />} onClick={() => add({ name: '', caption: '' })} disabled={fields.length >= 24}>添加段落</Button>
        </>}
      </Form.List>
    </Form>
  </Modal>;
}

export function AliasEditor({ track, scope, close }: Props & { scope: 'artist' | 'topic' }) {
  const group = scope === 'artist' ? track.artistGroup : track.topicGroup;
  const [aliases, setAliases] = useState(group.aliases);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { await updateAliases(track, scope, aliases); message.success('共享别名已更新'); close(true); }
    catch (error) { message.error((error as Error).message); }
    finally { setBusy(false); }
  };
  return <Modal open title={scope === 'artist' ? '歌手共享别名' : '关联词共享别名'}
    onCancel={() => close()} onOk={submit} confirmLoading={busy} okText="更新整组">
    <p>本次修改将影响所有{scope === 'artist' ? '歌手' : '关联词'}为「{track[scope]}」的歌曲。</p>
    <Select mode="tags" value={aliases} onChange={setAliases} tokenSeparators={['，', ',']}
      maxCount={20} allowClear placeholder="输入别名，按回车添加" style={{ width: '100%', marginBlock: 16 }} />
  </Modal>;
}
