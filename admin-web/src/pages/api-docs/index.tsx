import { useState } from 'react';
import { Alert, Card, Tabs, Table, Tag, Typography, Input, Space, Collapse } from 'antd';
import { CodeOutlined, SearchOutlined } from '@ant-design/icons';

const { Title, Text, Paragraph, Link } = Typography;

interface ApiEndpoint {
  method: string;
  path: string;
  description: string;
  auth: string;
  params?: string;
  body?: string;
  response?: string;
}

interface ApiGroup {
  key: string;
  label: string;
  endpoints: ApiEndpoint[];
}

const apiGroups: ApiGroup[] = [
  {
    key: 'auth',
    label: '认证模块',
    endpoints: [
      { method: 'POST', path: '/identity/register', description: '注册新用户', auth: '无', body: '{ username: string, password: string, nickname?: string, phone?: string, email?: string }', response: '{ token: string, user: { id, username, nickname, role, ... } }' },
      { method: 'POST', path: '/identity/login', description: '用户名密码登录', auth: '无', body: '{ username: string, password: string }', response: '{ token: string, user: { id, username, nickname, role, ... } }' },
      { method: 'GET', path: '/identity/profile', description: '获取当前用户信息', auth: 'JWT', response: '{ id, username, nickname, phone, email, role, avatar_url, created_at, updated_at }' },
      { method: 'PATCH', path: '/identity/profile', description: '更新个人信息', auth: 'JWT', body: '{ nickname?: string, phone?: string, email?: string, currentPassword?: string, password?: string }', response: '更新后的用户信息' },
      { method: 'POST', path: '/identity/guest', description: '创建游客或恢复本浏览器中的游客身份', auth: '无', body: '{} 或 { guest_id, guest_secret }', response: '{ token, user, guest_id, guest_secret }' },
      { method: 'POST', path: '/identity/logout', description: '撤销当前会话，请同时清除本地凭据', auth: 'JWT', response: 'null' },
    ],
  },
  {
    key: 'sessions',
    label: '场次管理',
    endpoints: [
      { method: 'GET', path: '/sessions', description: '公开场次列表', auth: '无', params: 'organizer_id?（按主办方过滤）', response: '{ list: Session[]（每行含 organizer_id、organizer_name）, total: number }' },
      { method: 'GET', path: '/sessions/:id', description: '场次详情', auth: '无', params: 'id: 场次ID', response: 'Session 对象' },
      { method: 'GET', path: '/admin/sessions', description: '场次管理列表（含报名/投稿数）', auth: '主办 / 超管', params: 'page, page_size', response: '{ list, total, page, page_size }' },
      { method: 'POST', path: '/admin/sessions', description: '创建场次', auth: '主办 / 超管', body: '{ name, event_date, location, registration_start?, registration_end?, venue_info?, roadshow_selection_enabled?, roadshow_selection_open_at?, roadshow_slot_minutes?, roadshow_halftime_delay_minutes? }', response: 'Session 对象' },
      { method: 'PUT', path: '/admin/sessions/:id', description: '更新场次', auth: '主办 / 超管', body: 'Partial<Session>', response: 'Session 对象' },
      { method: 'PUT', path: '/admin/sessions/:id/cancel', description: '取消场次', auth: '主办 / 超管', response: 'Session 对象' },
      { method: 'PUT', path: '/admin/sessions/:id/restore', description: '恢复场次', auth: '主办 / 超管', response: 'Session 对象' },
      { method: 'DELETE', path: '/admin/sessions/:id', description: '删除场次（无关联数据时）', auth: '主办 / 超管', response: '{ id, name }' },
    ],
  },
  {
    key: 'roadshow',
    label: '路演报名',
    endpoints: [
      { method: 'POST', path: '/roadshow/registrations', description: '提交路演报名', auth: 'JWT', body: '{ session_id, song_name, artist_name, group_name, song_format(0|1), edited_file_url?, contact_phone, members[], has_other_performance(0|1), other_performance_detail?, additional_requirements?, device_info? }', response: '{ id: number }' },
      { method: 'GET', path: '/roadshow/registrations/mine', description: '我的报名列表', auth: 'JWT', params: 'page, page_size', response: '{ list: Registration[], total, page, page_size }' },
      { method: 'GET', path: '/roadshow/registrations/:id', description: '报名详情', auth: 'JWT', params: 'id', response: 'RegistrationDetail' },
      { method: 'GET', path: '/admin/roadshow/registrations', description: '报名管理列表', auth: '主办 / 超管', params: 'page, page_size, status, session_id, keyword, sort_by, sort_order', response: '{ list, total, page, page_size }' },
      { method: 'GET', path: '/admin/roadshow/registrations/:id', description: '报名管理详情', auth: '主办 / 超管', response: 'RegistrationDetail（含成员列表）' },
      { method: 'PUT', path: '/admin/roadshow/registrations/:id/status', description: '审核报名', auth: '主办 / 超管', body: '{ status: "pending"|"approved"|"rejected", review_comment? }', response: '{ id, status, review_comment }' },
      { method: 'POST', path: '/admin/roadshow/registrations/batch', description: '批量审核', auth: '主办 / 超管', body: '{ ids: number[], status, review_comment? }', response: '{ affected: number }' },
      { method: 'PUT', path: '/admin/roadshow/registrations/:id', description: '更新报名信息', auth: '主办 / 超管', body: 'Partial<Registration>', response: '{ id }' },
      { method: 'DELETE', path: '/admin/roadshow/registrations/:id', description: '删除报名', auth: '主办 / 超管', response: '{ id }' },
      { method: 'DELETE', path: '/admin/roadshow/registrations/batch', description: '批量删除', auth: '主办 / 超管', body: '{ ids: number[] }', response: '{ affected: number }' },
      { method: 'GET', path: '/admin/roadshow/registrations/export', description: '导出 Excel', auth: '主办 / 超管', params: 'session_id（必填）, status?', response: 'Excel 文件下载' },
    ],
  },
  {
    key: 'roadshow-ops',
    label: '路演选位 / 编排 / 媒体',
    endpoints: [
      { method: 'GET', path: '/roadshow/registrations/:id/positions', description: '获取选位看板（用户端）', auth: 'JWT', response: 'RoadshowPositionBoard' },
      { method: 'PUT', path: '/roadshow/registrations/:id/position', description: '用户选位', auth: 'JWT', body: '{ section: "regular"|"halftime", position_no: number }', response: '选位结果' },
      { method: 'DELETE', path: '/roadshow/registrations/:id/position', description: '用户取消选位', auth: 'JWT', response: 'null' },
      { method: 'GET', path: '/roadshow/registrations/:id/media', description: '查询音频与审核视频素材状态', auth: 'JWT', response: '{ registration_id, video_upload_enabled: boolean, audio: MediaSlot, review_video: MediaSlot }' },
      { method: 'POST', path: '/roadshow/registrations/:id/media/:type/upload-url', description: '申请上传票据（type=audio|review-video；对象存储未启用时 review-video 返回 403「对象存储未启用，暂不支持上传审核视频」，audio 不受影响）', auth: 'JWT', body: '{ file_name, content_type, file_size }', response: "TOS 启用: { mode:'direct', method:'PUT', upload_url, object_key, headers, expires_in, max_size }；未启用: { mode:'local', max_size }" },
      { method: 'POST', path: '/roadshow/registrations/:id/media/:type/complete', description: '直传完成回调（仅 direct 模式；对象存储未启用时 review-video 返回 403）', auth: 'JWT', body: '{ object_key: string }', response: 'MediaState' },
      { method: 'POST', path: '/roadshow/registrations/:id/media/:type', description: '本地回退上传（仅 TOS 未启用；review-video 恒被 403 拦截「对象存储未启用，暂不支持上传审核视频」）', auth: 'JWT', body: 'multipart/form-data: file', response: 'MediaState' },
      { method: 'GET', path: '/admin/roadshow/registrations/arrangement/:sessionId', description: '获取编排视图', auth: '主办 / 超管', response: 'RoadshowArrangement' },
      { method: 'PUT', path: '/admin/roadshow/registrations/arrangement/:sessionId', description: '保存编排（乐观锁 expected_version）', auth: '主办 / 超管', body: '{ expected_version?, items: [{ registration_id, section, position_no, locked }] }', response: 'RoadshowArrangement' },
      { method: 'POST', path: '/admin/roadshow/registrations/media-download-manifest', description: '批量媒体下载清单', auth: '主办 / 超管', body: "{ ids: number[], media_types?: ('audio'|'review-video')[] }", response: '{ items: [{ registration_id, media_type, group_order, filename, download_url }], unavailable: [...] }' },
    ],
  },
  {
    key: 'object-storage',
    label: '对象存储配置',
    endpoints: [
      { method: 'GET', path: '/admin/object-storage', description: '获取对象存储配置', auth: '管理员', response: '{ enabled, accessKeyId, hasAccessKeySecret, secretUnreadable, region, endpoint, bucket, ... }' },
      { method: 'PUT', path: '/admin/object-storage', description: '更新对象存储配置', auth: '管理员', body: '{ enabled, accessKeyId, accessKeySecret?, region, endpoint, bucket, publicBaseUrl?, keyPrefix, roadshowMediaNameTemplate? }', response: '更新后的配置' },
      { method: 'POST', path: '/admin/object-storage/test', description: '测试 Bucket 连接（使用已保存配置）', auth: '管理员', response: '{ ok, bucket, region, requestId }' },
      { method: 'GET', path: '/admin/object-storage/access', description: '获取私有对象签名读取地址', auth: '管理员', params: 'url', response: '{ accessUrl, availability }' },
    ],
  },
  {
    key: 'catalog',
    label: '本地曲库',
    endpoints: [
      { method: 'GET', path: '/catalog/tracks', description: '曲库选曲与关联词搜索', auth: 'JWT', params: 'q, artist, style, order, page, page_size', response: '{ list, total, page, page_size }' },
      { method: 'GET', path: '/catalog/artists', description: '可选歌手', auth: 'JWT', response: 'string[]' },
      { method: 'GET', path: '/catalog/tracks/:id/audio/:key', description: '试听本地段落', auth: 'JWT', params: '可选 Range 请求头', response: '音频，支持单一字节区间' },
      { method: 'GET', path: '/studio/tracks', description: '管理曲库', auth: '管理员', params: 'view=active|archive，支持选曲查询参数', response: '曲目、别名分组与版本' },
      { method: 'POST', path: '/studio/tracks', description: '创建曲目', auth: '管理员', body: '{ title, artist, topic?, styles?, aliases?, extras? }', response: '{ id, version }' },
      { method: 'GET', path: '/studio/tracks/sheet', description: '下载空白模板或可选曲库', auth: '管理员', params: 'kind=blank|active', response: 'XLSX' },
      { method: 'POST', path: '/studio/tracks/sheet', description: '读取工作簿，不写入数据库', auth: '管理员', body: 'multipart/form-data，file', response: '{ rows }' },
      { method: 'POST', path: '/studio/tracks/import', description: '批量比对及确认新增曲目', auth: '管理员', body: '{ rows, confirm? }', response: '{ stamp, preview } 或 { added, tracks }' },
      { method: 'PUT', path: '/studio/tracks/:id', description: '编辑资料和段落', auth: '管理员', body: '完整曲目信息和 version', response: '{ id, version }' },
      { method: 'PATCH', path: '/studio/tracks/:id/visibility', description: '归档或恢复曲目', auth: '管理员', body: '{ version, archived }', response: '{ id, version }' },
      { method: 'PUT', path: '/studio/tracks/:id/terms', description: '维护整组共享别名', auth: '管理员', body: '{ scope, trackVersion, version, aliases }', response: '{ version }' },
      { method: 'PUT', path: '/studio/tracks/:id/audio/:key', description: '保存单段音频', auth: '管理员', body: 'multipart/form-data，file、version', response: '{ id, version }' },
    ],
  },
  {
    key: 'submissions',
    label: '投稿与场次歌单',
    endpoints: [
      { method: 'POST', path: '/requests', description: '提交混合歌单', auth: 'JWT', body: '{ eventId, entries }，每单 1 至 50 曲', response: '{ id }' },
      { method: 'GET', path: '/requests', description: '我的投稿', auth: 'JWT', params: 'page, page_size', response: '分页列表' },
      { method: 'GET', path: '/requests/:id', description: '我的投稿详情', auth: 'JWT', response: '含投稿时段落快照' },
      { method: 'GET', path: '/desk/requests', description: '查询管辖的投稿', auth: '主办 / 超管', params: 'page, page_size, session_id, status, keyword', response: '分页列表' },
      { method: 'GET', path: '/desk/requests/:id', description: '审核详情', auth: '主办 / 超管', response: '含当前和原始分类' },
      { method: 'POST', path: '/desk/reviews', description: '整单审核', auth: '主办 / 超管', body: '{ ids, status, review_comment? }', response: '{ affected }' },
      { method: 'DELETE', path: '/desk/requests', description: '删除投稿及其明细', auth: '主办 / 超管', body: '{ ids }', response: '{ affected }' },
      { method: 'PATCH', path: '/desk/requests/:id/entries/:entry', description: '修改手填分类', auth: '主办 / 超管', body: '{ category }', response: '{ id, category }' },
      { method: 'GET', path: '/desk/summary', description: '投稿统计，含所有状态', auth: '主办 / 超管', params: 'session_id?', response: '次数排行、场次统计' },
      { method: 'GET', path: '/desk/events/:event/lineup', description: '汇总已收录歌曲', auth: '主办 / 超管', response: '{ eventId, cancelled, rows }' },
      { method: 'PATCH', path: '/desk/events/:event/lineup/:group', description: '逐曲确认最终段落', auth: '主办 / 超管', body: '{ token, choice }', response: '{ group, choice }' },
      { method: 'GET', path: '/desk/events/:event/workbook', description: '场次歌单导出', auth: '主办 / 超管', params: 'kind=all|standard|home', response: '四表 XLSX' },
    ],
  },
  {
    key: 'users',
    label: '用户管理',
    endpoints: [
      { method: 'GET', path: '/admin/users', description: '用户列表', auth: '管理员', params: 'page, page_size, keyword, role(0|1|2)', response: '{ list: User[]（每项含 status(1|0)、organizer_name）, total, page, page_size }' },
      { method: 'GET', path: '/admin/users/:id', description: '用户详情', auth: '管理员', response: 'User 对象（含 role: 0|1|2、status: 1|0、organizer_name）' },
      { method: 'POST', path: '/admin/users', description: '创建用户（role=2 时 organizer_name 必填；用户名重复返回 409「用户名已被使用」）', auth: '管理员', body: '{ username, password, nickname?, phone?, email?, role?(0|1|2), organizer_name? }', response: 'User 对象' },
      { method: 'PUT', path: '/admin/users/:id', description: '更新用户资料（白名单字段，不能修改自己）', auth: '管理员', body: '{ nickname?, phone?, email?, organizer_name? }', response: 'User 对象' },
      { method: 'PUT', path: '/admin/users/:id/role', description: '修改用户角色（升为 2 时 organizer_name 必填；不能修改自己的角色）', auth: '管理员', body: '{ role: 0|1|2, organizer_name? }', response: '{ id, role, organizer_name }' },
      { method: 'PUT', path: '/admin/users/:id/status', description: '启用/停用用户（不能修改自己的状态）', auth: '管理员', body: '{ status: 1|0 }', response: '{ id, status }' },
    ],
  },
  {
    key: 'organizers',
    label: '主办方（公共）',
    endpoints: [
      { method: 'GET', path: '/organizers', description: '公共主办方列表（无需鉴权，供场次/路演归属选择；status=1 且 organizer_name 非空且 role∈{1,2}）', auth: '无', response: '{ list: [{ id, name }], total }' },
    ],
  },
  {
    key: 'dashboard',
    label: '仪表盘',
    endpoints: [
      { method: 'GET', path: '/admin/dashboard', description: '数据概览', auth: '管理员', response: '{ summary, pending, trend, upcoming_sessions, recent_activity, generated_at }' },
    ],
  },
  {
    key: 'upload',
    label: '文件上传',
    endpoints: [
      { method: 'POST', path: '/upload', description: '上传文件（路演剪辑版音频等）', auth: 'JWT', body: 'multipart/form-data: file', response: '{ url, filename, originalname }' },
    ],
  },
  {
    key: 'logs',
    label: '日志与事件',
    endpoints: [
      { method: 'DELETE', path: '/admin/system-logs/clear-filtered', description: '按过滤条件清理日志', auth: '管理员' },
      { method: 'GET', path: '/admin/client-events/:id', description: '客户端事件详情', auth: '管理员' },
      { method: 'GET', path: '/admin/system-logs', description: '系统日志列表', auth: '管理员', params: 'page, page_size, level, type, keyword', response: '{ list: SystemLog[], total, page, page_size }' },
      { method: 'GET', path: '/admin/system-logs/:id', description: '系统日志详情', auth: '管理员', response: 'SystemLog 对象' },
      { method: 'DELETE', path: '/admin/system-logs/:id', description: '删除单条日志', auth: '管理员', response: '{ id }' },
      { method: 'DELETE', path: '/admin/system-logs/batch', description: '批量删除日志', auth: '管理员', body: '{ ids: number[] }', response: '{ affected }' },
      { method: 'DELETE', path: '/admin/system-logs/clear', description: '清空所有日志', auth: '管理员', response: '{ cleared: true }' },
      { method: 'POST', path: '/signals', description: '提交功能使用结果', auth: 'JWT', body: '{ area, result, platform? }', response: '{ eventId }' },
      { method: 'GET', path: '/admin/client-events', description: '客户端事件列表', auth: '管理员', params: 'page, page_size, event_type, keyword', response: '{ list, total, page, page_size }' },
      { method: 'DELETE', path: '/admin/client-events/:id', description: '删除事件', auth: '管理员', response: '{ id }' },
      { method: 'DELETE', path: '/admin/client-events/batch', description: '批量删除事件', auth: '管理员', body: '{ ids: number[] }', response: '{ affected }' },
    ],
  },
  {
    key: 'appearance',
    label: '站点外观',
    endpoints: [
      { method: 'GET', path: '/appearance', description: '公开配色', auth: '无', response: '{ theme }' },
      { method: 'PUT', path: '/studio/appearance', description: '修改预设配色', auth: '管理员', body: '{ theme: ocean | iris | forest }', response: '{ theme }' },
    ],
  },
  {
    key: 'notifications',
    label: '活动通知',
    endpoints: [
      { method: 'GET', path: '/admin/notification-drafts', description: '草稿列表', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/notification-drafts/:id', description: '草稿详情', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/notification-drafts', description: '创建草稿', auth: '主办 / 超管' },
      { method: 'PUT', path: '/admin/notification-drafts/:id', description: '编辑草稿', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/notification-drafts/:id/archive', description: '归档草稿', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/notification-drafts/:id/restore', description: '恢复草稿', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/notification-drafts/:id/preview', description: '预览单条草稿', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/push-channels', description: '渠道配置', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/push-channels/logs', description: '渠道操作记录', auth: '主办 / 超管' },
      { method: 'PUT', path: '/admin/push-channels/:provider', description: '更新渠道配置', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/push-channels/:provider/dry-run', description: '模拟渠道校验', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/push-deliveries', description: '发送记录', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/push-deliveries/:id', description: '发送记录详情', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/push-deliveries/capabilities', description: '当前模拟能力', auth: '主办 / 超管' },
      { method: 'GET', path: '/admin/push-deliveries/recipients', description: '查询已同意的设备', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/push-deliveries', description: '冻结通知预览', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/push-deliveries/:id/approve', description: '审批单条通知', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/push-deliveries/:id/execute', description: '本地模拟执行', auth: '主办 / 超管' },
      { method: 'POST', path: '/admin/push-deliveries/:id/cancel', description: '取消通知', auth: '主办 / 超管' },
      { method: 'GET', path: '/push-devices', description: '我的设备', auth: '注册用户' },
      { method: 'GET', path: '/push-devices/channels', description: '可登记渠道', auth: '注册用户' },
      { method: 'POST', path: '/push-devices', description: '登记设备并明确同意', auth: '注册用户' },
      { method: 'POST', path: '/push-devices/:id/confirm', description: '设备验证码确认', auth: '注册用户' },
      { method: 'POST', path: '/push-devices/:id/withdraw', description: '撤回同意并清理设备令牌', auth: '注册用户' },
    ],
  },
];

const methodColors: Record<string, string> = {
  GET: 'blue',
  POST: 'green',
  PUT: 'orange',
  PATCH: 'purple',
  DELETE: 'red',
};

export default function ApiDocsPage() {
  const [search, setSearch] = useState('');

  const filteredGroups = apiGroups.map((group) => ({
    ...group,
    endpoints: group.endpoints.filter(
      (ep) =>
        !search ||
        ep.path.toLowerCase().includes(search.toLowerCase()) ||
        ep.description.includes(search) ||
        ep.method.includes(search.toUpperCase()),
    ),
  })).filter((g) => g.endpoints.length > 0);

  const totalCount = apiGroups.reduce((sum, g) => sum + g.endpoints.length, 0);

  return (
    <Card
      title={
        <Space>
          <CodeOutlined />
          <span>API 文档</span>
          <Tag color="blue">{totalCount} 个接口</Tag>
        </Space>
      }
      extra={
        <Input
          prefix={<SearchOutlined />}
          placeholder="搜索路径 / 描述 / 方法"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 280 }}
          allowClear
        />
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        title="开放平台 2.0 接口索引"
        description={
          <span>
            完整的请求示例和权限说明见 <Link href="/docs/" target="_blank" rel="noreferrer">开发文档</Link>。
          </span>
        }
      />
      <Paragraph type="secondary" style={{ marginBottom: 24 }}>
        所有接口基础路径为 <Text code>/open/v2</Text>。需要认证的接口请在请求头携带
        <Text code> Authorization: Bearer {'<token>'}</Text>。
        主办方只能操作自己的场次。曲库写入、账号和站点配置由超级管理员管理。
      </Paragraph>

      <Tabs
        items={filteredGroups.map((group) => ({
          key: group.key,
          label: (
            <Space>
              <span>{group.label}</span>
              <Tag>{group.endpoints.length}</Tag>
            </Space>
          ),
          children: (
            <Table
              dataSource={group.endpoints}
              rowKey={(r) => `${r.method}-${r.path}`}
              pagination={false}
              size="middle"
              columns={[
                {
                  title: '方法',
                  dataIndex: 'method',
                  width: 80,
                  render: (v: string) => <Tag color={methodColors[v]} style={{ fontWeight: 700 }}>{v}</Tag>,
                },
                {
                  title: '路径',
                  dataIndex: 'path',
                  width: 320,
                  render: (v: string) => <Text code copyable style={{ fontSize: 13 }}>{v}</Text>,
                },
                { title: '说明', dataIndex: 'description', width: 200 },
                {
                  title: '认证',
                  dataIndex: 'auth',
                  width: 100,
                  render: (v: string) => {
                    if (v === '无') return <Tag>无</Tag>;
                    if (v === 'JWT') return <Tag color="blue">JWT</Tag>;
                    if (v.includes('管理员')) return <Tag color="red">管理员</Tag>;
                    return <Tag>{v}</Tag>;
                  },
                },
                {
                  title: '参数 / 请求体',
                  render: (_, r) => (
                    <div>
                      {r.params && (
                        <div style={{ marginBottom: 4 }}>
                          <Text type="secondary" style={{ fontSize: 12 }}>参数: </Text>
                          <Text code style={{ fontSize: 12 }}>{r.params}</Text>
                        </div>
                      )}
                      {r.body && (
                        <div>
                          <Text type="secondary" style={{ fontSize: 12 }}>Body: </Text>
                          <Text code style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{r.body}</Text>
                        </div>
                      )}
                      {!r.params && !r.body && <Text type="secondary">-</Text>}
                    </div>
                  ),
                },
                {
                  title: '响应',
                  dataIndex: 'response',
                  render: (v: string) => v ? <Text code style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{v}</Text> : <Text type="secondary">-</Text>,
                },
              ]}
            />
          ),
        }))}
      />
    </Card>
  );
}
