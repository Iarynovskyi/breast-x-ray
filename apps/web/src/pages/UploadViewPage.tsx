import { Alert, Skeleton } from '@mantine/core';
import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router';

import { ApiError, uploadImageUrl, useUpload } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';
import { uploadMeta, UploadStatus, UploadWarnings } from '../components/uploads/UploadStatus';
import { clampZoom, DEFAULT_VIEW, Viewer, type ViewState } from '../components/viewer/Viewer';
import { dateTimeLabel, viewLabel } from '../lib/format';

/** «проєкція PA», «проєкція фронтальна (авто)», але «проєкція не визначена» без повтору. */
const viewPrefix = (l: string) => (l.startsWith('проєкція') ? l : `проєкція ${l}`);

const btn: React.CSSProperties = {
  height: 36,
  minWidth: 36,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--ms-border-strong)',
  background: 'var(--ms-surface)',
  color: 'var(--ms-text)',
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 13,
};

/**
 * Перегляд власного завантаженого знімка (лаборант): лише знімок, стан і попередження про якість — без результатів
 * моделі й теплової карти. Чужі завантаження сервер не віддає (404).
 */
export function UploadViewPage() {
  const { id } = useParams();
  const { hasRole } = useAuth();
  const { data: u, isLoading, error } = useUpload(id);
  const [view, setView] = useState<ViewState>(DEFAULT_VIEW);
  const onView = useCallback((v: ViewState) => setView(v), []);

  if (isLoading) {
    return (
      <div
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        aria-busy="true"
        aria-label="Завантаження знімка"
      >
        <Skeleton height={28} width="45%" />
        <Skeleton height={36} width={320} />
        <Skeleton height={420} />
      </div>
    );
  }
  if (!u) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Alert color="red" title={notFound ? 'Знімок не знайдено' : 'Не вдалося завантажити'}>
          {notFound
            ? 'Можна переглядати лише знімки, які ви завантажили самі.'
            : (error as Error | null)?.message}
        </Alert>
        <Link to="/upload">До завантаження</Link>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0 }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' }}>
        <Link to="/upload">← Завантаження</Link>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
          Знімок · пацієнт {u.patientCode}
          {u.numberLabel ? ` · дослідження ${u.numberLabel}` : ''}
        </h1>
        <UploadStatus u={u} />
        <span style={{ color: 'var(--ms-muted)', fontSize: 13, flexBasis: '100%' }}>
          {uploadMeta(u)} · завантажено {dateTimeLabel(u.createdAt)}
          {u.studyId || u.viewPosition ? ` · ${viewPrefix(viewLabel(u))}` : ''}
        </span>
      </header>
      {u.warnings.length > 0 && (
        <Alert color="violet" variant="light" title="Якість знімка" data-testid="quality-alert">
          <UploadWarnings u={u} />
          <span style={{ fontSize: 13 }}>Якщо можливо, перезніміть знімок і завантажте ще раз.</span>
        </Alert>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          style={btn}
          aria-label="Збільшити"
          onClick={() => setView({ ...view, zoom: clampZoom(view.zoom * 1.25) })}
        >
          +
        </button>
        <button
          type="button"
          style={btn}
          aria-label="Зменшити"
          onClick={() => setView({ ...view, zoom: clampZoom(view.zoom / 1.25) })}
        >
          −
        </button>
        <button
          type="button"
          style={btn}
          aria-pressed={view.invert}
          onClick={() => setView({ ...view, invert: !view.invert })}
        >
          Інвертувати
        </button>
        <button type="button" style={btn} onClick={() => setView(DEFAULT_VIEW)}>
          Скинути
        </button>
        {hasRole('doctor') && u.studyId && (
          <Link to={`/studies/${u.studyId}`} style={{ alignSelf: 'center', marginLeft: 8 }}>
            Відкрити картку дослідження
          </Link>
        )}
      </div>
      <div
        style={{
          height: 'calc(100vh - 300px)',
          minHeight: 360,
          display: 'flex',
          background: 'var(--ms-viewer-bg)',
          borderRadius: 12,
          padding: 12,
        }}
      >
        {u.stage === 'error' ? (
          <span style={{ color: 'var(--ms-muted)', margin: 'auto' }}>Знімок не збережено.</span>
        ) : (
          <Viewer
            src={uploadImageUrl(u.id)}
            alt={`Завантажений знімок, пацієнт ${u.patientCode}`}
            view={view}
            onView={onView}
          />
        )}
      </div>
      {!hasRole('doctor') && (
        <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
          Результати аналізу (ризик, стани, висновок) бачить лише лікар.
        </span>
      )}
      <Disclaimer />
    </div>
  );
}
