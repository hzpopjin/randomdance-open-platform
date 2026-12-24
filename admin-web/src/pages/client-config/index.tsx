import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Space, message } from 'antd';
import { appearanceKey, getAppearance, setAppearance, themes, type Theme } from '../../services/client-config';

export default function SiteAppearance() {
  const client = useQueryClient();
  const current = useQuery({ queryKey: appearanceKey, queryFn: getAppearance });
  const change = useMutation({
    mutationFn: setAppearance,
    onSuccess: ({ data }) => {
      client.setQueryData(appearanceKey, data.theme);
      message.success('已更新站点配色');
    },
    onError: error => message.error(error.message),
  });
  return <Card title="站点外观" loading={current.isLoading}>
    <p style={{ marginBottom: 20 }}>选择配色后立即应用到当前页面。其他访客刷新后即可看到新配色。</p>
    <Space wrap>
      {(Object.keys(themes) as Theme[]).map(theme => <Button key={theme}
        style={{ backgroundColor: themes[theme].color, color: '#fff', height: 64, width: 164 }}
        disabled={change.isPending} aria-pressed={current.data === theme} onClick={() => change.mutate(theme)}>
        {themes[theme].name}{current.data === theme && ' · 使用中'}
      </Button>)}
    </Space>
  </Card>;
}
