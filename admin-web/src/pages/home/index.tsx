import { Button, Card, Row, Col, Typography, Space, Alert } from 'antd';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightOutlined, CheckCircleOutlined, CustomerServiceOutlined,
  FormOutlined, PlayCircleOutlined,
  SafetyCertificateOutlined, UserOutlined, CrownOutlined,
} from '@ant-design/icons';
import { useAuthStore } from '../../stores/authStore';

const { Title, Text, Paragraph } = Typography;

export default function HomePage() {
  const navigate = useNavigate();
  const { isGuest, token } = useAuthStore();

  const quickActions = [
    { title: '路演报名', desc: '提交表演曲目、成员与联系方式', icon: <FormOutlined />, color: 'var(--rd-primary)', path: '/roadshow/create', button: '立即报名', primary: true },
    { title: '随舞歌单投稿', desc: '选择曲库段落或手填歌曲，可混合投稿', icon: <PlayCircleOutlined />, color: '#31c48d', path: '/playlist/browse', button: '开始投稿', primary: true },
    { title: '我的报名', desc: '查看路演报名记录与审核状态', icon: <UserOutlined />, color: 'var(--rd-primary)', path: '/roadshow/mine', button: '查看记录' },
    { title: '我的投稿', desc: '查看随舞歌单投稿记录', icon: <CustomerServiceOutlined />, color: 'var(--rd-primary)', path: '/playlist/mine', button: '查看记录' },
  ];

  const workflow = token && !isGuest
    ? ['登录平台账号', '选择路演报名或歌单投稿', '在线跟踪审核状态']
    : ['选择主办方和活动场次', '填写路演报名或选择想跳的歌', '在当前浏览器查看审核结果'];

  return (
    <div className="rd-page-shell">
      <section className="rd-home-hero">
        <div className="rd-container">
          <Row gutter={[40, 32]} align="middle">
            <Col xs={24} lg={14}>
              <div className="rd-pill" style={{ marginBottom: 22 }}>
                <SafetyCertificateOutlined /> 开放平台报名与投稿入口
              </div>
              <Title className="rd-home-title">随机舞蹈中文站<br /><span style={{ color: 'var(--rd-primary)' }}>开放平台</span></Title>
              <Paragraph className="rd-home-subtitle">
                想上台表演，可以提交路演报名。想把喜欢的歌加入随舞歌单，可以从曲库选择段落，也可以手填歌曲。
              </Paragraph>
              <Space size={12} wrap>
                <Button type="primary" size="large" icon={<FormOutlined />} onClick={() => navigate('/roadshow/create')}>路演报名</Button>
                <Button size="large" icon={<PlayCircleOutlined />} onClick={() => navigate('/playlist/browse')}>随舞歌单投稿</Button>
              </Space>
            </Col>
            <Col xs={24} lg={10}>
              <Card className="rd-glass-card" style={{ borderRadius: 28 }} styles={{ body: { padding: 28 } }}>
                <div className="rd-hero-panel">
                  <div className="rd-brand-mark rd-hero-mark">RD</div>
                  <div>
                    <Text style={{ color: 'rgba(255,255,255,0.78)' }}>Random Dance Open Platform</Text>
                    <Title level={2} style={{ color: '#fff', margin: '8px 0 0' }}>报名、投稿与审核</Title>
                  </div>
                  <div style={{ display: 'grid', gap: 12 }}>
                    {workflow.map((item) => (
                      <div key={item} className="rd-hero-step"><CheckCircleOutlined /> {item}</div>
                    ))}
                  </div>
                </div>
              </Card>
            </Col>
          </Row>
        </div>
      </section>
      {isGuest && (
        <div className="rd-container" style={{ paddingTop: 20 }}>
          <Alert
            type="info"
            showIcon
            icon={<CrownOutlined />}
            message="你正在使用游客模式"
            description="本浏览器保存了游客凭据。退出后将无法用它查看已有记录，注册或登录其他账号不会合并游客记录。"
            action={<Button size="small" type="primary" onClick={() => navigate('/login')}>登录 / 注册</Button>}
          />
        </div>
      )}
      <section className="rd-home-actions-section">
        <div className="rd-container">
          <div className="rd-section-heading">
            <div>
              <Title level={3} style={{ margin: 0 }}>参与活动</Title>
              <Text type="secondary">提交后可在「我的报名」或「我的投稿」查看进度。</Text>
            </div>
          </div>
          <Row gutter={[18, 18]}>
            {quickActions.map((action) => (
              <Col xs={24} md={12} key={action.title}>
                <Card className="rd-card-hover" style={{ borderRadius: 20, height: '100%' }} styles={{ body: { padding: 24 } }}>
                  <div className="rd-action-card-inner">
                    <div className="rd-icon-bubble" style={{ background: `color-mix(in srgb, ${action.color} 10%, white)`, color: action.color }}>{action.icon}</div>
                    <div className="rd-action-card-copy">
                      <Title level={5} style={{ margin: '0 0 4px' }}>{action.title}</Title>
                      <Text type="secondary">{action.desc}</Text>
                    </div>
                    <Button type={action.primary ? 'primary' : 'default'} onClick={() => navigate(action.path)}>
                      {action.button} <ArrowRightOutlined />
                    </Button>
                  </div>
                </Card>
              </Col>
            ))}
          </Row>
        </div>
      </section>
    </div>
  );
}
