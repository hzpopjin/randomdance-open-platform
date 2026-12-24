import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Form, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { useAuthStore } from '../../stores/authStore';
import { canAccessAdmin } from '../../utils/role';
import { dryRunPushChannel, getPushChannelLogs, getPushChannels, updatePushChannel } from '../../services/push-channels';
import { buildPushChannelInput, channelFieldNames, channelInitialValues, channelSecretNames, createPushRequestGate, pushFieldHelp, pushFieldLabel, pushProviderHelp, pushProviderLabels, pushRequestError, validatePushChannelInput } from '../../utils/pushChannels';
import type { PushChannelFormValues } from '../../utils/pushChannels';
import type { PushChannelConfig, PushChannelList, PushChannelLog, PushDryRunInput, PushProvider, PushProviderCatalog, PushScenario } from '../../types/push-channel';

interface Identity { id: number; token: string; role: string | number }
function useRequestBoundary(identity: Identity) {
  const [gate] = useState(createPushRequestGate);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; gate.invalidate(); };
  }, [gate]);
  const current = useCallback((ticket: number) => {
    const auth = useAuthStore.getState();
    return active.current && gate.current(ticket) && auth.token === identity.token && auth.user?.id === identity.id
      && auth.user?.role === identity.role && canAccessAdmin(auth.user?.role);
  }, [gate, identity.id, identity.token, identity.role]);
  return { gate, current };
}

// The PEM stays in form memory; only its presence is displayed. Password inputs strip newlines.
function PrivateKeyInput({ value, onChange, disabled, onReadingChange }: { value?: string; onChange?: (value: string) => void; disabled?: boolean; onReadingChange: (reading: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  useEffect(() => () => { ++generation.current; if (input.current) input.current.value = ''; onReadingChange(false); }, [onReadingChange]);
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <input ref={input} type="file" accept=".p8,.pem" aria-label="选择 APNs 私钥文件" style={{ display: 'none' }} disabled={disabled || reading}
      onChange={async event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        const ticket = ++generation.current;
        setError(''); onChange?.('');
        if (file.size > 16384) { setError('私钥文件不能超过 16 KB'); return; }
        setReading(true); onReadingChange(true);
        try {
          const key = await file.text();
          if (ticket !== generation.current) return;
          if (!key.includes('-----BEGIN PRIVATE KEY-----')) { setError('请选择 PKCS#8 格式的 APNs .p8 私钥'); return; }
          onChange?.(key);
        } catch { if (ticket === generation.current) setError('无法读取私钥文件，请重新选择'); }
        finally { if (ticket === generation.current) { setReading(false); onReadingChange(false); } }
      }} />
    <Space wrap><Button icon={<UploadOutlined />} disabled={disabled} loading={reading} onClick={() => input.current?.click()}>选择 .p8 私钥</Button>
      <Typography.Text type="secondary">{value ? '已载入新的私钥（内容已隐藏）' : '未选择新私钥'}</Typography.Text>
      {value && <Button size="small" disabled={disabled} onClick={() => { ++generation.current; onChange?.(''); }}>撤销新私钥</Button>}
    </Space>
    {error && <Typography.Text type="danger">{error}</Typography.Text>}
  </Space>;
}

function ChannelEditor({ identity, catalog, config, close, reload, saved, tested }: {
  identity: Identity; catalog: PushProviderCatalog; config: PushChannelConfig;
  close: () => void; reload: () => void; saved: () => void; tested: () => void;
}) {
  const [form] = Form.useForm<PushChannelFormValues>();
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [keyReading, setKeyReading] = useState(false);
  const keyReadingRef = useRef(false);
  const onKeyReadingChange = useCallback((reading: boolean) => { keyReadingRef.current = reading; setKeyReading(reading); }, []);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [requiresReload, setRequiresReload] = useState(false);
  const reloadRequired = useRef(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [retry, setRetry] = useState<PushDryRunInput | null>(null);
  const attempt = useRef<PushDryRunInput | null>(null);
  const [result, setResult] = useState<PushChannelLog | null>(null);
  const boundary = useRequestBoundary(identity);
  const clearSecrets = useCallback(() => {
    form.resetFields([...channelSecretNames(catalog).map(name => ['secrets', name] as ['secrets', string]), ...channelSecretNames(catalog).map(name => ['clearSecrets', name] as ['clearSecrets', string])]);
  }, [form, catalog]);
  useEffect(() => () => { clearSecrets(); }, [clearSecrets]);
  const dismiss = () => { boundary.gate.invalidate(); clearSecrets(); close(); };
  const refresh = () => { boundary.gate.invalidate(); clearSecrets(); reload(); };
  const submit = async (values: PushChannelFormValues) => {
    if (pending.current || reloadRequired.current || attempt.current || keyReadingRef.current) return;
    const ticket = boundary.gate.next();
    if (!boundary.current(ticket)) { clearSecrets(); return; }
    const input = buildPushChannelInput(catalog, config, values);
    const validation = validatePushChannelInput(catalog, config, input);
    if (validation) { setError(validation); return; }
    pending.current = true;
    setBusy('save'); setError(''); setResult(null);
    try {
      await updatePushChannel(catalog.provider, input);
      if (boundary.current(ticket)) saved();
    } catch {
      if (boundary.current(ticket)) {
        // The write might have committed even when its acknowledgement was lost.
        reloadRequired.current = true; setRequiresReload(true);
        setError('保存结果未确认，或配置版本已变化。请重新加载最新配置并核对后再编辑；密钥输入已清空。');
      }
    } finally {
      clearSecrets();
      if (input.secrets) Object.keys(input.secrets).forEach(name => { delete input.secrets![name]; });
      if (boundary.current(ticket)) { pending.current = false; setBusy(null); }
    }
  };
  const run = async (scenario?: PushScenario) => {
    if (pending.current || reloadRequired.current || dirtyRef.current || !config.configured || config.mode !== 'dry_run') return;
    const ticket = boundary.gate.next();
    if (!boundary.current(ticket)) return;
    const existing = attempt.current;
    if ((existing && scenario) || (!existing && !scenario)) return;
    let input: PushDryRunInput;
    try { input = existing || { revision: config.revision, scenario: scenario!, idempotencyKey: crypto.randomUUID() }; }
    catch { setError('此浏览器无法生成安全的请求标识，请使用支持 crypto.randomUUID 的安全环境'); return; }
    attempt.current = input;
    pending.current = true; setBusy('test'); setError(''); setResult(null);
    try {
      const response = await dryRunPushChannel(catalog.provider, input);
      if (boundary.current(ticket)) { setResult(response.data); attempt.current = null; setRetry(null); tested(); }
    } catch {
      if (boundary.current(ticket)) {
        setRetry(input);
        setError('模拟结果未确认。可使用同一请求标识安全重试；若配置版本已变化，请重新加载配置。');
      }
    } finally { if (boundary.current(ticket)) { pending.current = false; setBusy(null); } }
  };
  return <Card title={pushProviderLabels[catalog.provider]} extra={<Tag>{catalog.platform === 'ios' ? 'iOS' : 'Android'}</Tag>}>
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Alert type="info" showIcon title="本页保存配置与本地模拟；真实通知须在通知工作区单独批准" description={pushProviderHelp[catalog.provider]} />
      <Space wrap><Tag>{config.mode === 'live' ? '真实服务通知模式' : config.mode === 'dry_run' ? '本地模拟模式' : '已停用'}</Tag>
        <Tag color={config.configured ? 'blue' : 'default'}>{config.configured ? '本地必填配置齐全' : '配置未齐全'}</Tag>
        <Typography.Text type="secondary">版本 v{config.revision} · {config.updated_at || '尚未保存'}</Typography.Text>
      </Space>
      {config.mode === 'live' && !config.live_send_available && <Alert type="warning" title="已保存真实模式，但全局真实发送当前关闭" />}
      {error && <Alert type="error" showIcon title={error} />}
      {requiresReload && <Button icon={<ReloadOutlined />} onClick={refresh}>重新加载最新配置</Button>}
      <Form form={form} layout="vertical" initialValues={channelInitialValues(catalog, config)} onFinish={submit}
        disabled={!!busy || requiresReload || !!retry} onValuesChange={() => { dirtyRef.current = true; setDirty(true); setResult(null); }}>
        <Form.Item name="mode" label="运行模式" rules={[{ required: true }]}>
          <Select options={[{ value: 'disabled', label: '停用（可保存未完整配置）' }, { value: 'dry_run', label: '仅本地模拟（要求必填配置齐全）' }, { value: 'live', label: '真实服务通知（需逐条批准）', disabled: !config.live_send_available }]} />
        </Form.Item>
        {channelFieldNames(catalog).map(name => <Form.Item key={name} name={['fields', name]} label={pushFieldLabel(catalog.provider, name)}
          extra={pushFieldHelp(catalog, name)}
          rules={[{ pattern: /^[A-Za-z0-9._:-]*$/, message: '仅支持字母、数字及 . _ : -' },
            ...(name === 'teamId' || name === 'keyId' ? [{ pattern: /^(?:[A-Z0-9]{10})?$/, message: '须为 10 位大写字母或数字' }] : []),
            ...(name === 'appId' && catalog.provider === 'vivo' ? [{ pattern: /^\d*$/, message: 'vivo App ID 须为数字' }] : []),
            ...(name === 'category' && catalog.provider === 'vivo' ? [{ pattern: /^[01]?$/, message: '分类仅允许 0 或 1' }] : []),
            ...(name === 'marketingCategory' && catalog.provider === 'vivo' ? [{ pattern: /^0?$/, message: '营销分类仅允许 0' }] : [])]}>
          <Input maxLength={128} autoComplete="off" />
        </Form.Item>)}
        <Typography.Paragraph type="secondary">密钥不会回显。留空保留已保存值，填写新值将替换；勾选“清除已保存密钥”会在保存时删除该项。选择文件只在本页读取，点击保存后才提交配置。</Typography.Paragraph>
        {channelSecretNames(catalog).map(name => <div key={name}>
          <Space wrap><Typography.Text strong>{pushFieldLabel(catalog.provider, name)}</Typography.Text>
            <Tag color={config.hasSecrets[name] ? 'blue' : 'default'}>{config.hasSecrets[name] ? '已保存密钥' : '未保存密钥'}</Tag>
            {catalog.requiredSecrets.includes(name) && <Typography.Text type="secondary">启用模式必填</Typography.Text>}
          </Space>
          <Form.Item noStyle shouldUpdate={(prev, next) => prev.clearSecrets?.[name] !== next.clearSecrets?.[name]}>{({ getFieldValue }) =>
            <Form.Item name={['secrets', name]} label={`新的${pushFieldLabel(catalog.provider, name)}`} style={{ marginTop: 8 }}>
              {name === 'authKey'
                ? <PrivateKeyInput onReadingChange={onKeyReadingChange} disabled={!!busy || requiresReload || !!retry || !!getFieldValue(['clearSecrets', name])} />
                : <Input.Password autoComplete="new-password" maxLength={4096} visibilityToggle={false} placeholder="留空保留已保存密钥" disabled={!!busy || requiresReload || !!retry || !!getFieldValue(['clearSecrets', name])} />}
            </Form.Item>
          }</Form.Item>
          <Form.Item name={['clearSecrets', name]} valuePropName="checked"><Checkbox onChange={() => form.resetFields([['secrets', name]])}>清除已保存密钥</Checkbox></Form.Item>
        </div>)}
        <Space wrap><Button type="primary" htmlType="submit" disabled={!!busy || requiresReload || !!retry || keyReading} loading={busy === 'save'}>保存配置</Button><Button disabled={false} onClick={dismiss}>取消编辑</Button></Space>
      </Form>
      <Card size="small" title="本地模拟测试">
        <Typography.Paragraph type="secondary">仅测试已保存的版本 v{config.revision}。不会验证厂商凭据，不接入 SDK，不上传设备 Token，不联系推送服务，也不代表送达。</Typography.Paragraph>
        {dirty && <Typography.Paragraph type="secondary">请先保存更改，或取消编辑后重新选择渠道。</Typography.Paragraph>}
        {!config.configured || config.mode !== 'dry_run' ? <Typography.Paragraph type="secondary">请先补全必填配置并保存为“仅本地模拟”模式。</Typography.Paragraph> : null}
        <Space wrap>
          <Button disabled={!!busy || requiresReload || dirty || !!retry || !config.configured || config.mode !== 'dry_run'} onClick={() => void run('accepted')}>模拟接受</Button>
          <Button disabled={!!busy || requiresReload || dirty || !!retry || !config.configured || config.mode !== 'dry_run'} onClick={() => void run('rejected')}>模拟拒绝</Button>
          {retry && <><Button loading={busy === 'test'} onClick={() => void run()}>重试同一次模拟</Button><Button disabled={!!busy} onClick={refresh}>重新加载配置</Button></>}
          {busy === 'test' && <Typography.Text type="secondary">正在记录本地模拟…</Typography.Text>}
        </Space>
        {result && <Alert style={{ marginTop: 16 }} showIcon type={result.status === 'simulated_success' ? 'success' : 'warning'}
          title={result.status === 'simulated_success' ? '本地模拟：接受' : '本地模拟：拒绝'} description={`模拟记录 #${result.id} · 配置版本 v${result.config_revision} · 未发送任何推送`} />}
      </Card>
    </Space>
  </Card>;
}

function PushWorkspace({ identity }: { identity: Identity }) {
  const [data, setData] = useState<PushChannelList | null>(null);
  const [selected, setSelected] = useState<PushProvider | undefined>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [logs, setLogs] = useState<PushChannelLog[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const logsPending = useRef(false);
  const [logsError, setLogsError] = useState('');
  const listing = useRequestBoundary(identity);
  const logListing = useRequestBoundary(identity);
  const load = useCallback(async () => {
    const ticket = listing.gate.next();
    if (!listing.current(ticket)) return;
    setLoading(true); setError(''); setData(null);
    try {
      const response = await getPushChannels();
      if (listing.current(ticket)) {
        setData(response.data);
        setSelected(previous => response.data.providers.some(item => item.provider === previous) ? previous : response.data.providers[0]?.provider);
      }
    } catch { if (listing.current(ticket)) setError(pushRequestError); }
    finally { if (listing.current(ticket)) setLoading(false); }
  }, [listing.gate, listing.current]);
  const loadLogs = useCallback(async (before?: number) => {
    if (before !== undefined && logsPending.current) return;
    const ticket = logListing.gate.next();
    if (!logListing.current(ticket)) return;
    logsPending.current = true; setLogsLoading(true); setLogsError('');
    try {
      const response = await getPushChannelLogs(before);
      if (logListing.current(ticket)) {
        setLogs(previous => before === undefined ? response.data.items : [...new Map([...previous, ...response.data.items].map(item => [item.id, item])).values()]);
        setNextBefore(response.data.nextBefore);
      }
    } catch { if (logListing.current(ticket)) setLogsError(pushRequestError); }
    finally { if (logListing.current(ticket)) { logsPending.current = false; setLogsLoading(false); } }
  }, [logListing.gate, logListing.current]);
  useEffect(() => { void load(); void loadLogs(); }, [load, loadLogs]);
  const catalog = data?.providers.find(item => item.provider === selected);
  const config = data?.configs.find(item => item.provider === selected);
  return <Space orientation="vertical" size="large" style={{ width: '100%' }}>
    <div><Typography.Title level={3}>推送渠道配置</Typography.Title>
      <Alert type="warning" showIcon title={data?.live_send_available ? "真实发送已开放，渠道仍须单独启用" : "真实发送默认关闭，真实发送不可用"} description="为当前主办方管理 iOS / Android 渠道配置和模拟日志。本页不向厂商发送请求；模拟成功不代表凭据有效或设备收到通知。真实通知须在单设备活动服务通知页面逐条预览、批准、执行，并符合厂商分类与模板审核要求。" />
    </div>
    <Space wrap><Button icon={<ReloadOutlined />} loading={loading} onClick={() => { setNotice(''); void load(); }}>重新加载配置（放弃未保存输入）</Button>
      <Select aria-label="推送渠道" placeholder="选择推送渠道" value={selected} style={{ width: 260 }} disabled={loading || !data}
        options={data?.providers.map(item => ({ value: item.provider, label: pushProviderLabels[item.provider] }))}
        onChange={value => { setSelected(value); setNotice(''); }} />
    </Space>
    {error && <Alert type="error" showIcon title={error} />}
    {notice && <Alert type="success" showIcon title={notice} />}
    {catalog && config && <ChannelEditor key={`${catalog.provider}:${config.revision}`} identity={identity} catalog={catalog} config={config}
      close={() => { setSelected(undefined); setNotice(''); }} reload={() => { setNotice(''); void load(); }}
      saved={() => { setNotice('配置已保存，密钥输入已清空；发送须在通知工作区逐条确认'); void load(); void loadLogs(); }} tested={() => void loadLogs()} />}
    {!loading && data && !selected && <Typography.Text type="secondary">请选择渠道以查看或编辑配置。</Typography.Text>}
    <Card title="配置与本地模拟日志" extra={<Button icon={<ReloadOutlined />} loading={logsLoading} onClick={() => void loadLogs()}>刷新日志</Button>}>
      <Typography.Paragraph type="secondary">仅包含当前主办方的配置保存与本地模拟结果，每次读取 50 条；不会展示密钥或设备 Token。</Typography.Paragraph>
      {logsError && <Alert type="error" showIcon title={logsError} style={{ marginBottom: 16 }} />}
      <Table<PushChannelLog> rowKey="id" dataSource={logs} loading={logsLoading} pagination={false} scroll={{ x: 750 }} locale={{ emptyText: '暂无配置或模拟记录' }} columns={[
        { title: '记录', dataIndex: 'id', width: 90 },
        { title: '渠道', dataIndex: 'provider', render: (provider: PushProvider) => pushProviderLabels[provider] || '未知渠道' },
        { title: '操作', dataIndex: 'operation', render: operation => operation === 'config_updated' ? '保存配置' : '本地模拟' },
        { title: '结果', dataIndex: 'status', render: status => <Tag color={status === 'simulated_success' ? 'blue' : 'orange'}>{{ simulated_success: '模拟接受', simulated_failure: '模拟拒绝', saved_disabled: '已保存（停用）', saved_dry_run: '已保存（本地模拟）' }[status] || '未知结果'}</Tag> },
        { title: '结果代码', dataIndex: 'code', render: code => ['CONFIG_SAVED', 'DRY_RUN_ACCEPTED', 'DRY_RUN_REJECTED'].includes(code) ? code : '未知代码' },
        { title: '配置版本', dataIndex: 'config_revision', width: 100 },
        { title: '时间', dataIndex: 'created_at', width: 190 },
      ]} />
      {nextBefore !== null && <Button style={{ marginTop: 16 }} disabled={logsLoading} onClick={() => void loadLogs(nextBefore)}>加载更早的 50 条</Button>}
    </Card>
  </Space>;
}

export default function PushConfigPage() {
  const { user, token } = useAuthStore();
  if (!user || !token || !canAccessAdmin(user.role)) return null;
  return <PushWorkspace key={`${user.id}:${user.role}:${token}`} identity={{ id: user.id, role: user.role, token }} />;
}
