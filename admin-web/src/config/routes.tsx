import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useEffect, lazy, Suspense } from 'react';
import { Spin } from 'antd';
import AdminLayout from '../components/layout/AdminLayout';
import UserHeader from '../components/layout/UserHeader';
import RequireAuth from '../components/auth/RequireAuth';
import HomePage from '../pages/home/index';
import LoginPage from '../pages/login/index';
import RegisterPage from '../pages/register/index';
import { useAuthStore } from '../stores/authStore';
import RequireRole from '../components/auth/RequireRole';
import { canAccessAdmin, isSuperAdmin } from '../utils/role';

// Load the selected workflow only after the user enters its route.
const DashboardPage = lazy(() => import('../pages/dashboard/index'));
const SessionListPage = lazy(() => import('../pages/session/index'));
const RoadshowListPage = lazy(() => import('../pages/roadshow/index'));
const RoadshowCreatePage = lazy(() => import('../pages/roadshow/create/index'));
const MyRegistrationsPage = lazy(() => import('../pages/roadshow/mine/index'));
const RoadshowPositionPage = lazy(() => import('../pages/roadshow/position/index'));
const SubmissionListPage = lazy(() => import('../pages/submission/list/index'));
const SubmissionDetailPage = lazy(() => import('../pages/submission/detail/index'));
const SubmissionStatisticsPage = lazy(() => import('../pages/submission/statistics/index'));
const UserListPage = lazy(() => import('../pages/user/index'));
const AdminProfilePage = lazy(() => import('../pages/admin/profile'));
const PlaylistBrowsePage = lazy(() => import('../pages/playlist/browse/index'));
const MySubmissionsPage = lazy(() => import('../pages/playlist/mine/index'));
const SubmissionUserDetailPage = lazy(() => import('../pages/playlist/detail/index'));
const ClientEventsPage = lazy(() => import('../pages/client-events/index'));
const SystemLogsPage = lazy(() => import('../pages/system-logs/index'));
const ApiDocsPage = lazy(() => import('../pages/api-docs/index'));
const ProfilePage = lazy(() => import('../pages/profile'));
const PlaylistPage = lazy(() => import('../pages/playlist/index'));
const SiteAppearance = lazy(() => import('../pages/client-config/index'));
const RoadshowMediaUploadPage = lazy(() => import('../pages/roadshow/media/index'));
const RoadshowArrangementPage = lazy(() => import('../pages/roadshow/arrangement/index'));
const ObjectStoragePage = lazy(() => import('../pages/object-storage/index'));
const NotificationDraftsPage = lazy(() => import('../pages/notification-drafts/index'));
const PushConfigPage = lazy(() => import('../pages/push-config/index'));
const PushDeliveriesPage = lazy(() => import('../pages/push-deliveries/index'));
const NotificationsPage = lazy(() => import('../pages/notifications/index'));
const OrganizerPage = lazy(() => import('../pages/organizer/index'));

function RouteFallback() {
  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}>
      <Spin size="large" />
    </div>
  );
}

function AuthInit() {
  const { token, user, fetchProfile, setAuthReady } = useAuthStore();
  useEffect(() => {
    if (token && !user) fetchProfile();
    else if (!token) setAuthReady(true);
  }, [fetchProfile, setAuthReady, token, user]);
  return null;
}

function RootLayout() {
  const location = useLocation();
  const isAdmin = location.pathname.startsWith('/admin');
  return (
    <>
      <AuthInit />
      {!isAdmin && <UserHeader />}
      <Suspense fallback={<RouteFallback />}><Outlet /></Suspense>
    </>
  );
}

// /admin 默认落地页：按角色感知跳转（超管 → 数据大屏，主办方 → 场次管理）。
function AdminIndexRedirect() {
  const { user, token, authReady } = useAuthStore();
  if (token && !user && !authReady) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}>
        <Spin size="large" />
      </div>
    );
  }
  const role = user?.role;
  if (isSuperAdmin(role)) return <Navigate to="/admin/dashboard" replace />;
  if (canAccessAdmin(role)) return <Navigate to="/admin/sessions" replace />;
  return <Navigate to="/" replace />;
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  {
    element: <RootLayout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/roadshow/create', element: <RequireAuth><RoadshowCreatePage /></RequireAuth> },
      { path: '/roadshow/mine', element: <RequireAuth><MyRegistrationsPage /></RequireAuth> },
      { path: '/roadshow/position/:id', element: <RequireAuth><RoadshowPositionPage /></RequireAuth> },
      { path: '/roadshow/media', element: <RequireAuth><Suspense fallback={<RouteFallback />}><RoadshowMediaUploadPage /></Suspense></RequireAuth> },
      { path: '/playlist/browse', element: <RequireAuth><PlaylistBrowsePage /></RequireAuth> },
      { path: '/playlist/mine', element: <RequireAuth><MySubmissionsPage /></RequireAuth> },
      { path: '/playlist/detail/:id', element: <RequireAuth><SubmissionUserDetailPage /></RequireAuth> },
      { path: '/notifications', element: <Suspense fallback={<RouteFallback />}><NotificationsPage /></Suspense> },
      { path: '/profile', element: <RequireAuth><ProfilePage /></RequireAuth> },
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <AdminIndexRedirect /> },
          { path: 'dashboard', element: <RequireRole roles={[1]}><DashboardPage /></RequireRole> },
          { path: 'sessions', element: <SessionListPage /> },
          { path: 'push-deliveries', element: <RequireRole roles={[1, 2]}><Suspense fallback={<RouteFallback />}><PushDeliveriesPage /></Suspense></RequireRole> },
          { path: 'push-config', element: <RequireRole roles={[1, 2]}><Suspense fallback={<RouteFallback />}><PushConfigPage /></Suspense></RequireRole> },
          { path: 'notification-drafts', element: <RequireRole roles={[1, 2]}><Suspense fallback={<RouteFallback />}><NotificationDraftsPage /></Suspense></RequireRole> },
          { path: 'roadshow', element: <RoadshowListPage /> },
          { path: 'roadshow/arrangement', element: <Suspense fallback={<RouteFallback />}><RoadshowArrangementPage /></Suspense> },
          { path: 'object-storage', element: <RequireRole roles={[1]}><Suspense fallback={<RouteFallback />}><ObjectStoragePage /></Suspense></RequireRole> },
          { path: 'organizers', element: <RequireRole roles={[1]}><Suspense fallback={<RouteFallback />}><OrganizerPage /></Suspense></RequireRole> },
          {
            path: 'submissions',
            children: [
              { index: true, element: <Navigate to="/admin/submissions/list" replace /> },
              { path: 'list', element: <SubmissionListPage /> },
              { path: ':id/detail', element: <SubmissionDetailPage /> },
              { path: 'statistics', element: <SubmissionStatisticsPage /> },
            ],
          },
          { path: 'playlist', element: <RequireRole roles={[1]}><Suspense fallback={<RouteFallback />}><PlaylistPage /></Suspense></RequireRole> },
          { path: 'appearance', element: <RequireRole roles={[1]}><Suspense fallback={<RouteFallback />}><SiteAppearance /></Suspense></RequireRole> },
          { path: 'users', element: <RequireRole roles={[1]}><UserListPage /></RequireRole> },
          { path: 'profile', element: <AdminProfilePage /> },
          { path: 'client-events', element: <RequireRole roles={[1]}><ClientEventsPage /></RequireRole> },
          { path: 'system-logs', element: <RequireRole roles={[1]}><SystemLogsPage /></RequireRole> },
          { path: 'api-docs', element: <RequireRole roles={[1]}><ApiDocsPage /></RequireRole> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);
