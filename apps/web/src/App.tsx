import { Skeleton } from '@mantine/core';
import { lazy, type ReactNode, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';

import { useLiveEvents } from './api/events';
import { PAGE_ROLES } from './auth/access';
import { RequireAuth } from './auth/RequireAuth';
import { SessionWatcher } from './auth/SessionWatcher';
import { CriticalAlerts } from './components/CriticalAlerts';
import { Disclaimer } from './components/Disclaimer';
import { Layout } from './components/Layout';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { LoginPage } from './pages/LoginPage';
import { UploadPage } from './pages/UploadPage';
import { UploadViewPage } from './pages/UploadViewPage';
import { WorklistPage } from './pages/WorklistPage';

// окремі частини бандла: картка (переглядач), статистика (графіки), адміністрування, телефон, «Про систему»
const StudyPage = lazy(() => import('./pages/StudyPage').then((m) => ({ default: m.StudyPage })));
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const MobilePage = lazy(() => import('./pages/MobilePage').then((m) => ({ default: m.MobilePage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })));

/** Поки вантажиться частина бандла — скелетон замість «стрибка». */
function Lazy({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div
          style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 14 }}
          aria-busy="true"
          aria-label="Завантаження сторінки"
        >
          <Skeleton height={28} width={260} />
          <Skeleton height={120} />
          <Skeleton height={280} />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function NotFound() {
  return (
    <div style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 style={{ margin: 0, fontSize: 20 }}>Сторінку не знайдено</h1>
      <a href="/">До робочого списку</a>
      <Disclaimer />
    </div>
  );
}

/** Частина застосунку після входу: живі оновлення (SSE) і стеження за тайм-аутом сесії. */
function SignedIn() {
  const live = useLiveEvents();
  return (
    <>
      <SessionWatcher />
      <CriticalAlerts />
      <Routes>
        <Route
          path="/"
          element={
            <Layout live={live}>
              <WorklistPage live={live} />
            </Layout>
          }
        />
        <Route
          path="/studies/:id"
          element={
            <RequireAuth roles={PAGE_ROLES.study}>
              <Lazy>
                <StudyPage />
              </Lazy>
            </RequireAuth>
          }
        />
        <Route
          path="/upload"
          element={
            <RequireAuth roles={PAGE_ROLES.upload}>
              <Layout live={live}>
                <UploadPage />
              </Layout>
            </RequireAuth>
          }
        />
        <Route
          path="/uploads/:id"
          element={
            <RequireAuth roles={PAGE_ROLES.upload}>
              <Layout live={live}>
                <UploadViewPage />
              </Layout>
            </RequireAuth>
          }
        />
        <Route
          path="/m"
          element={
            <RequireAuth roles={PAGE_ROLES.mobile}>
              <Lazy>
                <MobilePage />
              </Lazy>
            </RequireAuth>
          }
        />
        <Route
          path="/stats"
          element={
            <RequireAuth roles={PAGE_ROLES.stats}>
              <Layout live={live}>
                <Lazy>
                  <StatsPage />
                </Lazy>
              </Layout>
            </RequireAuth>
          }
        />
        <Route
          path="/admin"
          element={
            <RequireAuth roles={PAGE_ROLES.admin}>
              <Layout live={live}>
                <Lazy>
                  <AdminPage />
                </Lazy>
              </Layout>
            </RequireAuth>
          }
        />
        <Route
          path="/about"
          element={
            <Layout live={live}>
              <Lazy>
                <AboutPage />
              </Lazy>
            </Layout>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/change-password"
        element={
          <RequireAuth allowPendingPassword>
            <SessionWatcher />
            <ChangePasswordPage />
          </RequireAuth>
        }
      />
      <Route
        path="/*"
        element={
          <RequireAuth>
            <SignedIn />
          </RequireAuth>
        }
      />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
