import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Form, Input, Select, Space, Tag, Typography } from 'antd';
import { useAuthStore } from '../../stores/authStore';
import { getOrganizers } from '../../services/registration';
import { confirmPushDevice, enrollPushDevice, getPushDevices, getPushEnrollmentChannels, withdrawPushDevice } from '../../services/push-devices';
import { pushProviderLabels, pushRequestError } from '../../utils/pushChannels';
import { usePushBoundary } from '../../utils/pushDeliveries';
import type { PushIdentity } from '../../utils/pushDeliveries';
import type { PushDevice, PushEnrollmentChannel, PushEnrollmentInput } from '../../types/push-delivery';

function Enrollment({ identity, organizerId, channel, liveEnabled, close, saved }: {
  identity: PushIdentity; organizerId: number; channel: PushEnrollmentChannel; liveEnabled: boolean; close: () => void; saved: () => void;
}) {
  const [form] = Form.useForm<{ deviceToken: string; consent: boolean }>();
  const boundary = usePushBoundary(identity);
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), blocked = useRef(false), payload = useRef<PushEnrollmentInput | null>(null);
  const clear = useCallback(() => { form.resetFields(); if (payload.current) payload.current.deviceToken = ''; }, [form]);
  useEffect(() => () => { clear(); }, [clear]);
  const submit = async (values: { deviceToken: string; consent: boolean }) => {
    if (pending.current || blocked.current || !channel.configured || !values.consent) return;
    const ticket = boundary.gate.next();
    if (!boundary.current(ticket)) { clear(); return; }
    let input: PushEnrollmentInput;
    try { input = { organizerId, provider: channel.provider, appIdentifier: channel.appIdentifier, deviceToken: values.deviceToken.trim(), consent: true, idempotencyKey: crypto.randomUUID() }; }
    catch { clear(); setError('此浏览器无法生成安全请求标识，请使用安全环境'); return; }
    payload.current = input; pending.current = true; setBusy(true); setError('');
    try {
      await enrollPushDevice(input);
      if (boundary.current(ticket)) saved();
    } catch {
      if (boundary.current(ticket)) { blocked.current = true; setUncertain(true); setError('登记结果未确认，Token 已清空。请重新加载设备列表核对，勿重复登记。'); }
    } finally {
      clear(); input.deviceToken = ''; payload.current = null;
      if (boundary.current(ticket)) { pending.current = false; setBusy(false); }
    }
  };
  return <Card size="small" title="主动登记本人设备">
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Typography.Text>{pushProviderLabels[channel.provider]} · {channel.appIdentifier}</Typography.Text>
      <Alert type={liveEnabled && channel.verificationReady ? 'info' : 'warning'} showIcon
        title={liveEnabled && channel.verificationReady ? '验证消息只发送到这台设备' : '验证暂不可用或仅本地模拟'}
        description={liveEnabled && channel.verificationReady ? '一次性验证码不会由接口回显。只有在这台设备收到验证码并完成验证后，才能接收真实通知。' : '真实发送默认关闭；缺少验证专用渠道、已审核模板或厂商资格时也无法完成验证。本地模拟不会发送验证码，不能获得已验证状态。'} />
      {error && <Alert type="error" showIcon title={error} />}
      {uncertain && <Button onClick={saved}>重新加载设备列表</Button>}
      <Form form={form} layout="vertical" preserve={false} disabled={busy || uncertain} onFinish={submit}>
        <Form.Item name="deviceToken" label="本人设备 Token" extra="填写当前设备由应用 SDK 返回的 Token。本页不自动读取设备，也不会保存输入到浏览器或回显已登记的 Token。"
          rules={[{ required: true, whitespace: true, message: '请输入本人设备 Token' }]}>
          <Input.Password autoComplete="new-password" visibilityToggle={false} maxLength={4096} />
        </Form.Item>
        <Form.Item name="consent" valuePropName="checked" rules={[{ validator: (_, value) => value === true ? Promise.resolve() : Promise.reject(new Error('请主动勾选同意')) }]}>
          <Checkbox>我同意仅接收所选主办方的活动服务通知，不含营销。可随时撤回；撤回无法召回已提交厂商的通知。</Checkbox>
        </Form.Item>
        <Space wrap><Button type="primary" htmlType="submit" loading={busy} disabled={uncertain || !channel.configured}>同意并登记设备</Button>
          <Button disabled={false} onClick={() => { boundary.gate.invalidate(); clear(); close(); }}>取消登记</Button></Space>
      </Form>
    </Space>
  </Card>;
}

function DeviceCard({ device, organizerName, identity, refresh }: { device: PushDevice; organizerName: string; identity: PushIdentity; refresh: () => void }) {
  const boundary = usePushBoundary(identity);
  const [form] = Form.useForm<{ code: string }>();
  const [busy, setBusy] = useState(false), [blocked, setBlocked] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), uncertain = useRef(false), payload = useRef<{ challengeId: string; code: string } | null>(null);
  const clear = useCallback(() => { form.resetFields(); if (payload.current) payload.current.code = ''; }, [form]);
  useEffect(() => () => { clear(); }, [clear]);
  const challenge = device.challenge;
  const canVerify = device.consentStatus === 'pending' && challenge?.mode === 'live' && challenge.state === 'sent'
    && challenge.attemptsRemaining > 0 && Date.parse(challenge.expiresAt) > Date.now();
  const run = async (code?: string) => {
    if (pending.current || uncertain.current || (code !== undefined && !canVerify)) return;
    const ticket = boundary.gate.next();
    if (!boundary.current(ticket)) { clear(); return; }
    pending.current = true; setBusy(true); setError('');
    const input = code === undefined ? null : { challengeId: challenge!.id, code: code.trim() };
    payload.current = input;
    try {
      if (input) await confirmPushDevice(device.id, input); else await withdrawPushDevice(device.id, device.revision);
      if (boundary.current(ticket)) refresh();
    } catch {
      if (boundary.current(ticket)) { uncertain.current = true; setBlocked(true); setError('操作未确认或验证码无效，输入已清空。请重新加载设备列表，核对状态和剩余次数后再操作。'); }
    } finally { clear(); if (input) input.code = ''; payload.current = null; if (boundary.current(ticket)) { pending.current = false; setBusy(false); } }
  };
  return <Card size="small" title={`${organizerName} · 设备 #${device.id}`}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Space wrap><Typography.Text>{pushProviderLabels[device.provider]} · {device.appIdentifier}</Typography.Text>
        <Tag color={device.consentStatus === 'active' && device.verified ? 'green' : 'default'}>{device.consentStatus === 'withdrawn' ? '已撤回' : device.consentStatus === 'active' && device.verified ? '已同意并验证' : '已同意，待验证'}</Tag></Space>
      {challenge && device.consentStatus === 'pending' && <Typography.Text type="secondary">
        {challenge.mode === 'dry_run' ? '本地模拟验证：未发送验证码，不能确认设备所有权。' : canVerify ? '请在实际设备查看一次性验证码。' : '验证消息尚未就绪、发送失败或已过期；请刷新核对状态。'}
        {' '}剩余尝试 {challenge.attemptsRemaining} 次 · 到期 {challenge.expiresAt}
      </Typography.Text>}
      {error && <Alert type="error" showIcon title={error} />}
      {blocked && <Button onClick={refresh}>重新加载设备列表</Button>}
      {canVerify && <Form form={form} preserve={false} layout="inline" disabled={busy || blocked} onFinish={({ code }) => void run(code)}>
        <Form.Item name="code" label="设备验证码" rules={[{ required: true, pattern: /^\d{8}$/, message: '请输入八位验证码' }]}>
          <Input.Password autoComplete="off" inputMode="numeric" maxLength={8} visibilityToggle={false} />
        </Form.Item><Form.Item><Button htmlType="submit" loading={busy}>确认设备</Button></Form.Item>
      </Form>}
      {device.consentStatus !== 'withdrawn' && <Button danger disabled={busy || blocked} onClick={() => void run()}>撤回该主办方通知同意</Button>}
    </Space>
  </Card>;
}

function NotificationWorkspace({ identity }: { identity: PushIdentity }) {
  const listing = usePushBoundary(identity), channelListing = usePushBoundary(identity);
  const [devices, setDevices] = useState<PushDevice[]>([]), [organizers, setOrganizers] = useState<{ id: number; name: string }[]>([]);
  const [organizerId, setOrganizerId] = useState<number>(), [selected, setSelected] = useState<string>();
  const [channels, setChannels] = useState<PushEnrollmentChannel[]>([]), [liveEnabled, setLiveEnabled] = useState(false);
  const [loading, setLoading] = useState(true), [channelLoading, setChannelLoading] = useState(false), [error, setError] = useState(''), [channelError, setChannelError] = useState('');
  const [epoch, setEpoch] = useState(0);
  const load = useCallback(async () => {
    const ticket = listing.gate.next(); if (!listing.current(ticket)) return;
    setEpoch(n => n + 1); setLoading(true); setError(''); setDevices([]); setSelected(undefined);
    try {
      const [res, names] = await Promise.all([getPushDevices(), getOrganizers()]);
      if (listing.current(ticket)) { setDevices(res.data.items); setOrganizers(names.data.list); }
    } catch { if (listing.current(ticket)) setError(pushRequestError); }
    finally { if (listing.current(ticket)) setLoading(false); }
  }, [listing.gate, listing.current]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const ticket = channelListing.gate.next(); setChannels([]); setSelected(undefined); setLiveEnabled(false); setChannelError('');
    if (organizerId === undefined || !channelListing.current(ticket)) { setChannelLoading(false); return; }
    setChannelLoading(true);
    void getPushEnrollmentChannels(organizerId).then(res => {
      if (channelListing.current(ticket)) { setChannels(res.data.items); setLiveEnabled(res.data.liveEnabled === true); }
    }).catch(() => { if (channelListing.current(ticket)) setChannelError(pushRequestError); }).finally(() => { if (channelListing.current(ticket)) setChannelLoading(false); });
  }, [organizerId, epoch, channelListing.gate, channelListing.current]);
  const channel = channels.find(item => `${item.provider}:${item.appIdentifier}` === selected);
  return <Space orientation="vertical" size="large" style={{ width: '100%', maxWidth: 960, padding: 24, margin: '0 auto', display: 'flex' }}>
    <div><Typography.Title level={3}>活动通知与设备同意</Typography.Title>
      <Typography.Paragraph>自行选择主办方并登记本人设备。主办方只能向自己的已同意用户发送单设备活动服务通知，不支持营销、定时或批量发送。</Typography.Paragraph>
      <Alert type="warning" showIcon title={liveEnabled ? '真实验证与通知需逐项满足条件' : '真实发送默认关闭 / 本地模拟'} description="设备 Token 和验证码始终隐藏，仅在当前操作中短暂使用。撤回同意不影响报名，但无法召回已提交厂商的通知。" /></div>
    <Button loading={loading} onClick={() => void load()}>重新加载设备与渠道</Button>
    {error && <Alert type="error" showIcon title={error} />}
    <Card title="选择接收通知的主办方">
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Select aria-label="通知主办方" placeholder="主动选择主办方" style={{ width: '100%' }} value={organizerId} disabled={loading} allowClear
          options={organizers.map(item => ({ value: item.id, label: `${item.name}（#${item.id}）` }))} onChange={value => { setSelected(undefined); setOrganizerId(value); }} />
        <Select aria-label="登记设备渠道" placeholder="选择应用与渠道" style={{ width: '100%' }} value={selected} disabled={loading || channelLoading || !organizerId} loading={channelLoading}
          options={channels.map(item => ({ value: `${item.provider}:${item.appIdentifier}`, label: `${pushProviderLabels[item.provider]} · ${item.appIdentifier}${item.configured ? '' : '（尚未配置）'}`, disabled: !item.configured }))} onChange={setSelected} />
        {channelError && <Alert type="error" title={channelError} />}
        {organizerId && !channelLoading && !channels.length && !channelError && <Typography.Text type="secondary">该主办方暂无可登记的推送渠道。</Typography.Text>}
        {organizerId && channel && <Enrollment key={`${organizerId}:${selected}:${epoch}`} identity={identity} organizerId={organizerId} channel={channel} liveEnabled={liveEnabled} close={() => setSelected(undefined)} saved={() => void load()} />}
      </Space>
    </Card>
    <Typography.Title level={4}>我的设备与同意记录</Typography.Title>
    {!loading && !devices.length && <Typography.Text type="secondary">暂无登记设备</Typography.Text>}
    {devices.map(device => <DeviceCard key={`${epoch}:${device.id}:${device.revision}`} device={device} identity={identity} refresh={() => void load()}
      organizerName={organizers.find(item => item.id === device.organizerId)?.name || `主办方 #${device.organizerId}`} />)}
  </Space>;
}

export default function NotificationsPage() {
  const { user, token, isGuest } = useAuthStore();
  if (!user || !token || isGuest || user.id <= 0 || user.status === 0) return <Alert style={{ margin: 24 }} type="info" showIcon title="请使用已启用的注册账号登录后管理通知" description={<a href="/login?redirect=%2Fnotifications">前往登录</a>} />;
  return <NotificationWorkspace key={`${user.id}:${user.role}:${token}`} identity={{ id: user.id, role: user.role, token }} />;
}
