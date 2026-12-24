import React from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { appearanceKey, getAppearance, themes } from './services/client-config';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { router } from './config/routes';
import './index.css';
import './App.css';
import './playlist.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 5_000,
    },
  },
});

function Site() {
  const { data = 'ocean' } = useQuery({ queryKey: appearanceKey, queryFn: getAppearance, staleTime: 60000 });
  React.useLayoutEffect(() => { document.documentElement.dataset.theme = data; }, [data]);
  return <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: themes[data].color, borderRadius: 10 } }}>
    <RouterProvider router={router} />
  </ConfigProvider>;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <Site />
    </QueryClientProvider>
  </React.StrictMode>
);
