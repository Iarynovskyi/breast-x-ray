import { BrowserRouter, Route, Routes } from 'react-router';

import { useLiveEvents } from './api/events';
import { RequireAuth } from './auth/RequireAuth';
import { SessionWatcher } from './auth/SessionWatcher';
import { Disclaimer } from './components/Disclaimer';
import { Layout } from './components/Layout';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { LoginPage } from './pages/LoginPage';
import { MobilePage } from './pages/MobilePage';
import { StudyPage } from './pages/StudyPage';
import { UploadPage } from './pages/UploadPage';
import { UploadViewPage } from './pages/UploadViewPage';
import { WorklistPage } from './pages/WorklistPage';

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
            <RequireAuth roles={['doctor']}>
              <StudyPage />
            </RequireAuth>
          }
        />
        <Route
          path="/upload"
          element={
            <RequireAuth roles={['technician', 'doctor']}>
              <Layout live={live}>
                <UploadPage />
              </Layout>
            </RequireAuth>
          }
        />
        <Route
          path="/uploads/:id"
          element={
            <RequireAuth roles={['technician', 'doctor']}>
              <Layout live={live}>
                <UploadViewPage />
              </Layout>
            </RequireAuth>
          }
        />
        <Route
          path="/m"
          element={
            <RequireAuth roles={['technician', 'doctor']}>
              <MobilePage />
            </RequireAuth>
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
