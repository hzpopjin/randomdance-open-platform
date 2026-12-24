import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Descriptions, Form, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { useAuthStore } from '../../stores/authStore';
import { canAccessAdmin } from '../../utils/role';
import { getPushChannels } from '../../services/push-channels';
import { approvePushDelivery, cancelPushDelivery, createPushDelivery, executePushDelivery, getPushDeliveries, getPushDelivery, getPushDeliveryCapabilities, getPushRecipients } from '../../services/push-deliveries';
import { pushProviderLabels, pushRequestError } from '../../utils/pushChannels';
import { approvalRemaining, canExecuteDelivery, deliveryStatusLabels, deliveryUncertainMessage, liveRecipientReady, parseVivoTemplate, usePushBoundary } from '../../utils/pushDeliveries';
import type { PushIdentity } from '../../utils/pushDeliveries';
import type { PushChannelConfig } from '../../types/push-channel';
import type { PushDevice, PushDelivery, PushDeliveryCapabilities, PushDeliveryInput } from '../../types/push-delivery';

function DeliveryComposer({ identity, recipient, config, liveEnabled, created, close, reload }: {
  identity: PushIdentity; recipient: PushDevice; config: PushChannelConfig; liveEnabled: boolean;
  created: (id: string) => void; close: () => void; reload: () => void;
}) {
  const boundary = usePushBoundary(identity);
  const [form] = Form.useForm<{ title: string; body: string; mode: 'dry_run' | 'live'; templateParams?: string }>();
  const [busy, setBusy] = useState(false), [retry, setRetry] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), attempt = useRef<PushDeliveryInput | null>(null);
  const liveReady = liveEnabled && config.mode === 'live' && liveRecipientReady(recipient);
  const run = async (values?: { title: string; body: string; mode: 'dry_run' | 'live'; templateParams?: string }) => {
    if (pending.current || (values && attempt.current) || (!values && !attempt.current) || !config.configured || config.mode === 'disabled' || recipient.consentStatus === 'withdrawn') return;
    const ticket = boundary.gate.next(); if (!boundary.current(ticket)) return;
    let input = attempt.current;
    if (!input && values) {
      if (values.mode === 'live' && !liveReady) { setError('真实发送条件尚未满足，请使用本地模拟'); return; }
      let vivoTemplate;
      if (recipient.provider === 'vivo') {
        try { vivoTemplate = parseVivoTemplate(config.fields.templateId || '', values.templateParams || '{}'); }
        catch { setError('请核对已审核模板 ID；变量必须是 JSON 对象，键为 keywords1 至 keywords999，值为不超过 1024 UTF-8 字节的字符串。不会自动映射标题和正文。'); return; }
      }
      try { input = { deviceId: recipient.id, configRevision: config.revision, deviceRevision: recipient.revision, title: values.title.trim(), body: values.body.trim(), mode: values.mode, idempotencyKey: crypto.randomUUID(), ...(vivoTemplate ? { vivoTemplate } : {}) }; }
      catch { setError('此浏览器无法生成安全请求标识，请使用安全环境'); return; }
    }
    if (!input) return;
    attempt.current = input; pending.current = true; setBusy(true); setError('');
    try { const response = await createPushDelivery(input); if (boundary.current(ticket)) { attempt.current = null; setRetry(false); form.resetFields(); created(response.data.id); } }
    catch { if (boundary.current(ticket)) { setRetry(true); setError('草稿创建结果未确认。只能用原请求标识重试同一草稿，或重新加载并核对记录；不会自动新建第二份。'); } }
    finally { if (boundary.current(ticket)) { pending.current = false; setBusy(false); } }
  };
  return <Card title="1. 创建单设备活动服务通知草稿">
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Typography.Text>用户 #{recipient.userId} · 设备 #{recipient.id} · {pushProviderLabels[recipient.provider]} · {recipient.appIdentifier}</Typography.Text>
      <Typography.Text type="secondary">配置版本 v{config.revision} · 同意版本 v{recipient.revision} · {liveRecipientReady(recipient) ? '设备已验证' : '设备未验证，只能本地模拟'}</Typography.Text>
      {error && <Alert type="error" showIcon title={error} />}
      <Form form={form} preserve={false} layout="vertical" initialValues={{ mode: 'dry_run', templateParams: '{}' }} disabled={busy || retry} onFinish={values => void run(values)}>
        <Form.Item name="mode" label="执行模式" rules={[{ required: true }]}><Select options={[
          { value: 'dry_run', label: '本地模拟（不发送）' }, { value: 'live', label: '真实服务通知（提交厂商）', disabled: !liveReady },
        ]} /></Form.Item>
        {!liveReady && <Typography.Paragraph type="secondary">真实发送需要全局启用、渠道设为真实模式、同意有效且设备验证成功。</Typography.Paragraph>}
        <Form.Item name="title" label="通知标题" rules={[{ required: true, whitespace: true, message: '请填写活动服务通知标题' }]}><Input maxLength={100} /></Form.Item>
        <Form.Item name="body" label="通知正文" rules={[{ required: true, whitespace: true, message: '请填写活动服务通知正文' }]}><Input.TextArea rows={4} maxLength={1000} showCount /></Form.Item>
        {recipient.provider === 'vivo' && <>
          <Typography.Paragraph>使用已配置的已审核服务模板：{config.fields.templateId || '尚未配置'}</Typography.Paragraph>
          <Form.Item name="templateParams" label="vivo 模板变量 JSON" extra="显式填写已审核模板要求的变量键和值；不会猜测或把标题、正文自动映射到模板。" rules={[{ required: true }]}><Input.TextArea rows={5} maxLength={24000} spellCheck={false} /></Form.Item>
        </>}
        <Space wrap><Button type="primary" htmlType="submit" loading={busy} disabled={retry}>创建不可变草稿</Button><Button disabled={false} onClick={() => { boundary.gate.invalidate(); form.resetFields(); close(); }}>取消编辑</Button></Space>
      </Form>
      {retry && <Space wrap><Button loading={busy} onClick={() => void run()}>重试创建同一草稿</Button><Button disabled={busy} onClick={reload}>重新加载并核对记录</Button></Space>}
    </Space>
  </Card>;
}

function DeliveryReview({ identity, delivery, recipient, config, liveEnabled, refresh }: {
  identity: PushIdentity; delivery: PushDelivery; recipient?: PushDevice; config?: PushChannelConfig; liveEnabled: boolean; refresh: () => void;
}) {
  const boundary = usePushBoundary(identity);
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [blocked, setBlocked] = useState(false), [error, setError] = useState(''), [now, setNow] = useState(Date.now());
  const pending = useRef(false), uncertain = useRef(false);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const fresh = !!recipient && !!config && recipient.revision === delivery.deviceRevision && config.revision === delivery.configRevision
    && recipient.consentStatus !== 'withdrawn' && config.configured && config.mode !== 'disabled';
  const modeReady = delivery.mode === 'dry_run' || (liveEnabled && config?.mode === 'live' && liveRecipientReady(recipient));
  const complete = typeof delivery.title === 'string' && !!delivery.title && typeof delivery.body === 'string' && !!delivery.body
    && (delivery.provider !== 'vivo' || !!delivery.vivoTemplate?.templateId);
  const executable = fresh && modeReady && complete && canExecuteDelivery(delivery, liveEnabled, now);
  const run = async (action: 'approve' | 'execute' | 'cancel') => {
    if (pending.current || uncertain.current || (action === 'approve' && (!confirmed || !fresh || !modeReady || !complete || delivery.status !== 'draft'))
      || (action === 'execute' && !executable) || (action === 'cancel' && !['draft', 'approved'].includes(delivery.status))) return;
    const ticket = boundary.gate.next(); if (!boundary.current(ticket)) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const operation = action === 'approve' ? approvePushDelivery : action === 'execute' ? executePushDelivery : cancelPushDelivery;
      await operation(delivery.id, delivery.revision);
      if (boundary.current(ticket)) refresh();
    } catch { if (boundary.current(ticket)) { uncertain.current = true; setBlocked(true); setError(deliveryUncertainMessage); } }
    finally { if (boundary.current(ticket)) { pending.current = false; setBusy(false); } }
  };
  return <Card title={`2. 完整预览与逐次确认 · 记录 #${delivery.id}`}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Space wrap><Tag color={delivery.mode === 'live' ? 'red' : 'blue'}>{delivery.mode === 'live' ? '真实发送' : '本地模拟 · 未发送'}</Tag><Tag>{deliveryStatusLabels[delivery.status] || '未知状态'}</Tag></Space>
      <Descriptions column={1} size="small" items={[
        { key: 'recipient', label: '唯一收件设备', children: `用户 #${delivery.userId} · 设备 #${delivery.deviceId} · ${pushProviderLabels[delivery.provider] || '未知渠道'} · ${recipient?.appIdentifier || '设备信息待核对'}` },
        { key: 'revision', label: '冻结版本', children: `配置 v${delivery.configRevision} · 设备同意 v${delivery.deviceRevision} · 记录 v${delivery.revision}` },
        { key: 'title', label: '完整标题', children: <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{delivery.title ?? '尚未读取完整内容，无法批准'}</div> },
        { key: 'body', label: '完整正文', children: <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{delivery.body ?? '尚未读取完整内容，无法批准'}</div> },
      ]} />
      {delivery.vivoTemplate && <div><Typography.Text strong>vivo 已审核模板 {delivery.vivoTemplate.templateId}</Typography.Text><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(delivery.vivoTemplate.templateParams, null, 2)}</pre></div>}
      {!fresh && ['draft', 'approved'].includes(delivery.status) && <Alert type="warning" title="配置、设备或同意已变化，当前草稿不能执行，请核对最新记录" />}
      {!modeReady && <Alert type="warning" title="真实发送未启用或设备未满足真实发送条件" />}
      {delivery.status === 'approved' && <Alert type={approvalRemaining(delivery, now) ? 'info' : 'warning'}
        title={approvalRemaining(delivery, now) ? `批准剩余 ${approvalRemaining(delivery, now)} 秒（最长 10 分钟）` : '批准已过期，不能执行'} description={`到期时间：${delivery.approvalExpiresAt || '未提供'}`} />}
      {['claimed', 'delivery_unknown'].includes(delivery.status) && <Alert type="warning" showIcon title="禁止重试此记录" description="请求可能已经提交厂商。请刷新查看记录或线下核对；不要重新新建相同通知规避此状态。" />}
      {delivery.status === 'provider_accepted' && <Alert type="info" title="厂商接受不代表设备已收到或已阅读" />}
      {error && <Alert type="error" showIcon title={error} />}
      {delivery.status === 'draft' && <Checkbox checked={confirmed} disabled={busy || blocked} onChange={event => setConfirmed(event.target.checked)}>我已核对完整内容、唯一收件设备和模式，确认仅为该用户的活动服务通知，且符合厂商分类与已审核模板要求。</Checkbox>}
      <Space wrap>
        {delivery.status === 'draft' && <Button type="primary" disabled={!confirmed || !fresh || !modeReady || !complete || blocked} loading={busy} onClick={() => void run('approve')}>批准这一次通知（10 分钟有效）</Button>}
        {delivery.status === 'approved' && <Button type="primary" danger={delivery.mode === 'live'} loading={busy} disabled={!executable || blocked} onClick={() => void run('execute')}>{delivery.mode === 'live' ? '执行一次真实发送' : '执行一次本地模拟'}</Button>}
        {['draft', 'approved'].includes(delivery.status) && <Button disabled={busy || blocked} onClick={() => void run('cancel')}>取消该记录</Button>}
        <Button onClick={refresh}>重新加载此记录</Button>
      </Space>
    </Space>
  </Card>;
}

function DeliveryWorkspace({ identity }: { identity: PushIdentity }) {
  const listing = usePushBoundary(identity), detailListing = usePushBoundary(identity);
  const [capabilities, setCapabilities] = useState<PushDeliveryCapabilities | null>(null), [configs, setConfigs] = useState<PushChannelConfig[]>([]), [recipients, setRecipients] = useState<PushDevice[]>([]), [deliveries, setDeliveries] = useState<PushDelivery[]>([]);
  const [selected, setSelected] = useState<string>(), [detail, setDetail] = useState<PushDelivery | null>(null), [loading, setLoading] = useState(true), [detailLoading, setDetailLoading] = useState(false), [error, setError] = useState(''), [detailError, setDetailError] = useState(''), [epoch, setEpoch] = useState(0);
  const load = useCallback(async () => {
    const ticket = listing.gate.next(); if (!listing.current(ticket)) return;
    detailListing.gate.invalidate(); setDetail(null); setDetailLoading(false); setSelected(undefined); setEpoch(n => n + 1); setLoading(true); setError(''); setCapabilities(null); setRecipients([]); setDeliveries([]); setConfigs([]);
    try {
      const [caps, channels, devices, records] = await Promise.all([getPushDeliveryCapabilities(), getPushChannels(), getPushRecipients(), getPushDeliveries()]);
      if (listing.current(ticket)) { setCapabilities(caps.data); setConfigs(channels.data.configs); setRecipients(devices.data.items); setDeliveries(records.data.items); }
    } catch { if (listing.current(ticket)) setError(pushRequestError); }
    finally { if (listing.current(ticket)) setLoading(false); }
  }, [listing.gate, listing.current, detailListing.gate]);
  const open = useCallback(async (id: string) => {
    const ticket = detailListing.gate.next(); if (!detailListing.current(ticket)) return;
    setSelected(undefined); setDetail(null); setDetailError(''); setDetailLoading(true);
    try {
      const [record, devices, channels, caps, records] = await Promise.all([getPushDelivery(id), getPushRecipients(), getPushChannels(), getPushDeliveryCapabilities(), getPushDeliveries()]);
      if (detailListing.current(ticket)) { setDetail(record.data); setRecipients(devices.data.items); setConfigs(channels.data.configs); setCapabilities(caps.data); setDeliveries(records.data.items); }
    } catch { if (detailListing.current(ticket)) setDetailError('未能读取完整记录，请重新加载后选择记录。未批准或执行任何新请求。'); }
    finally { if (detailListing.current(ticket)) setDetailLoading(false); }
  }, [detailListing.gate, detailListing.current]);
  useEffect(() => { void load(); }, [load]);
  const recipient = recipients.find(item => item.id === selected), config = configs.find(item => item.provider === recipient?.provider);
  const liveEnabled = capabilities?.liveEnabled === true && capabilities.policy === 'single_device_service_only';
  return <Space orientation="vertical" size="large" style={{ width: '100%' }}>
    <div><Typography.Title level={3}>单设备活动服务通知</Typography.Title>
      <Alert showIcon type="warning" title={liveEnabled ? '真实发送已开放，仍需逐条预览、批准与执行' : '真实发送默认关闭，仅可本地模拟'} description="只使用当前主办方自己的已同意设备。禁止营销、定时与批量发送。业务上属于活动服务，不等于已取得厂商服务分类或模板资格；须先核验厂商审核要求。" /></div>
    <Button loading={loading} onClick={() => void load()}>重新加载设备、配置与记录</Button>
    {error && <Alert type="error" showIcon title={error} />}
    <Select aria-label="通知收件设备" placeholder="选择一台已同意设备" style={{ width: '100%' }} value={selected} disabled={loading || detailLoading || !capabilities || capabilities.policy !== 'single_device_service_only'}
      options={recipients.filter(item => item.consentStatus !== 'withdrawn').map(item => ({ value: item.id, label: `用户 #${item.userId} · 设备 #${item.id} · ${pushProviderLabels[item.provider]} · ${item.appIdentifier} · ${liveRecipientReady(item) ? '已验证' : '仅本地模拟'}` }))}
      onChange={value => { detailListing.gate.invalidate(); setDetail(null); setDetailError(''); setSelected(value); }} />
    {!loading && !recipients.some(item => item.consentStatus !== 'withdrawn') && <Typography.Text type="secondary">暂无已同意设备。请由注册用户自行登记并验证设备。</Typography.Text>}
    {recipient && (!config?.configured || config.mode === 'disabled') && <Alert type="info" title="此渠道尚未配置完成或已停用，请先核对推送渠道配置" />}
    {recipient && config?.configured && config.mode !== 'disabled' && <DeliveryComposer key={`${epoch}:${recipient.id}:${recipient.revision}:${config.revision}`} identity={identity} recipient={recipient} config={config} liveEnabled={liveEnabled} created={id => void open(id)} close={() => setSelected(undefined)} reload={() => void load()} />}
    {detailLoading && <Typography.Text>正在读取完整通知与最新同意状态…</Typography.Text>}
    {detailError && <Alert type="error" title={detailError} />}
    {detail && <DeliveryReview key={`${detail.id}:${detail.revision}:${epoch}`} identity={identity} delivery={detail} recipient={recipients.find(item => item.id === detail.deviceId)} config={configs.find(item => item.provider === detail.provider)} liveEnabled={liveEnabled} refresh={() => void open(detail.id)} />}
    <Card title="当前主办方通知记录">
      <Typography.Paragraph type="secondary">不显示设备 Token。厂商接受不代表送达；已领取执行和结果未知记录不能重试。仅展示服务端返回的当前记录。</Typography.Paragraph>
      <Table<PushDelivery> rowKey="id" dataSource={deliveries} loading={loading} pagination={{ pageSize: 10 }} scroll={{ x: 850 }} columns={[
        { title: '记录', dataIndex: 'id' }, { title: '设备', dataIndex: 'deviceId' },
        { title: '渠道', dataIndex: 'provider', render: provider => pushProviderLabels[provider as keyof typeof pushProviderLabels] || '未知渠道' },
        { title: '模式', dataIndex: 'mode', render: mode => <Tag color={mode === 'live' ? 'red' : 'blue'}>{mode === 'live' ? '真实发送' : '本地模拟'}</Tag> },
        { title: '状态', dataIndex: 'status', render: status => deliveryStatusLabels[status] || '未知状态' },
        { title: '创建时间', dataIndex: 'createdAt' },
        { title: '操作', render: (_, record) => <Button disabled={loading} onClick={() => void open(record.id)}>查看完整记录</Button> },
      ]} />
    </Card>
  </Space>;
}

export default function PushDeliveriesPage() {
  const { user, token, isGuest } = useAuthStore();
  if (!user || !token || isGuest || user.status === 0 || !canAccessAdmin(user.role)) return null;
  return <DeliveryWorkspace key={`${user.id}:${user.role}:${token}`} identity={{ id: user.id, role: user.role, token }} />;
}
