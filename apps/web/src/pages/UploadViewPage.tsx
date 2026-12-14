import { useTranslation } from 'react-i18next';
import { Alert, Skeleton } from '@mantine/core';
import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router';

import { ApiError, uploadImageUrl, useUpload } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';
import { uploadMeta, UploadStatus, UploadWarnings } from '../components/uploads/UploadStatus';
import { clampZoom, DEFAULT_VIEW, Viewer, type ViewState } from '../components/viewer/Viewer';
import { dateTimeLabel, patientLabel, viewLabel } from '../lib/format';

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

export function UploadViewPage() {
  const { t } = useTranslation('upload');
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
        aria-label={t('view.loading')}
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
        <Alert color="red" title={notFound ? t('view.notFound') : t('view.loadFailed')}>
          {notFound ? t('view.onlyOwn') : (error as Error | null)?.message}
        </Alert>
        <Link to="/upload">{t('view.toUpload')}</Link>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0 }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' }}>
        <Link to="/upload">← {t('view.back')}</Link>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
          {u.numberLabel
            ? t('view.titleStudy', { patient: patientLabel(u.patientCode), number: u.numberLabel })
            : t('view.title', { patient: patientLabel(u.patientCode) })}
        </h1>
        <UploadStatus u={u} />
        <span style={{ color: 'var(--ms-muted)', fontSize: 13, flexBasis: '100%' }}>
          {t('view.meta', { meta: uploadMeta(u), date: dateTimeLabel(u.createdAt) })}
          {u.studyId || u.viewPosition
            ? ` · ${u.viewCode === 'unknown' ? viewLabel(u) : t('view.viewLabel', { view: viewLabel(u) })}`
            : ''}
        </span>
      </header>
      {u.warnings.length > 0 && (
        <Alert color="violet" variant="light" title={t('view.quality')} data-testid="quality-alert">
          <UploadWarnings u={u} />
          <span style={{ fontSize: 13 }}>{t('view.retakeHint')}</span>
        </Alert>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          style={btn}
          aria-label={t('study:viewer.zoomIn')}
          onClick={() => setView({ ...view, zoom: clampZoom(view.zoom * 1.25) })}
        >
          +
        </button>
        <button
          type="button"
          style={btn}
          aria-label={t('study:viewer.zoomOut')}
          onClick={() => setView({ ...view, zoom: clampZoom(view.zoom / 1.25) })}
        >
          -
        </button>
        <button
          type="button"
          style={btn}
          aria-pressed={view.invert}
          onClick={() => setView({ ...view, invert: !view.invert })}
        >
          {t('study:viewer.invert')}
        </button>
        <button type="button" style={btn} onClick={() => setView(DEFAULT_VIEW)}>
          {t('study:viewer.reset')}
        </button>
        {hasRole('doctor') && u.studyId && (
          <Link to={`/studies/${u.studyId}`} style={{ alignSelf: 'center', marginLeft: 8 }}>
            {t('view.openStudy')}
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
          <span style={{ color: 'var(--ms-muted)', margin: 'auto' }}>{t('view.notStored')}</span>
        ) : (
          <Viewer
            src={uploadImageUrl(u.id)}
            alt={t('view.alt', { patient: patientLabel(u.patientCode) })}
            view={view}
            onView={onView}
          />
        )}
      </div>
      {!hasRole('doctor') && (
        <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>{t('view.doctorOnly')}</span>
      )}
      <Disclaimer />
    </div>
  );
}
