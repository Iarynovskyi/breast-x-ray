import { BrowserRouter, Route, Routes } from 'react-router';

import { useLiveEvents } from './api/events';
import { Disclaimer } from './components/Disclaimer';
import { Layout } from './components/Layout';
import { StudyPage } from './pages/StudyPage';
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

export function AppRoutes() {
  const live = useLiveEvents();
  return (
    <Routes>
      <Route
        path="/"
        element={
          <Layout live={live}>
            <WorklistPage live={live} />
          </Layout>
        }
      />
      <Route path="/studies/:id" element={<StudyPage />} />
      <Route path="*" element={<NotFound />} />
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
