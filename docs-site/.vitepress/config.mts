import { defineConfig } from 'vitepress';

export default defineConfig({
  base: '/docs/',
  lang: 'zh-CN',
  title: '随机舞蹈开放平台',
  description: '开放平台 2.0 自部署、曲库、投稿、路演及管理接口指南',
  cleanUrls: true,
  srcExclude: ['api/music*.md', '**/*.local.md', '**/private/**'],
  themeConfig: {
    nav: [
      { text: '部署指南', link: '/guide/getting-started' },
      { text: '接口参考', link: '/api/overview', activeMatch: '/api/' },
      { text: 'GitHub', link: 'https://github.com/hzpopjin/randomdance-open-platform' },
    ],
    sidebar: [
      { text: '使用指南', items: [
        { text: '一次活动的流程', link: '/guide/introduction' },
        { text: '安装与部署', link: '/guide/getting-started' },
        { text: '登录与权限', link: '/guide/authentication' },
        { text: '活动通知与同意', link: '/guide/notifications' },
        { text: '通知配置与排查', link: '/guide/push-operations' },
      ] },
      { text: '接口参考', items: [
        { text: '请求约定', link: '/api/overview' },
        { text: '错误处理', link: '/api/errors' },
        { text: '曲库与试听', link: '/api/song' },
        { text: '投稿与审核', link: '/api/submission' },
        { text: '段落确认与导出', link: '/api/export' },
        { text: '场次管理', link: '/api/session' },
        { text: '路演报名', link: '/api/roadshow-registration' },
        { text: '路演选位与编排', link: '/api/roadshow-position' },
        { text: '路演素材与对象存储', link: '/api/upload-tos' },
        { text: '用户管理', link: '/api/user' },
        { text: '主办方', link: '/api/organizer' },
        { text: '通知与设备', link: '/api/push' },
        { text: '概览、外观与日志', link: '/api/system' },
      ] },
    ],
    outline: { level: [2, 3], label: '本页目录' },
    docFooter: { prev: '上一页', next: '下一页' },
    darkModeSwitchLabel: '主题',
    sidebarMenuLabel: '菜单',
    returnToTopLabel: '回到顶部',
    search: { provider: 'local' },
    footer: { message: '随机舞蹈开放平台 2.0' },
  },
});
