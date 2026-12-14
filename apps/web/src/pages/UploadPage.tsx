import { useTranslation } from 'react-i18next';
import { Alert, Button, Select } from '@mantine/core';
import { type DragEvent, useRef, useState } from 'react';
import { Link } from 'react-router';

import { useUploadConfig, useUploads } from '../api/client';
import type { Upload } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';
import { ConflictModal } from '../components/uploads/ConflictModal';
import { PatientField } from '../components/uploads/PatientField';
import { QrCode } from '../components/uploads/QrCode';
import {
  sizeLabel,
  uploadMeta,
  UploadReason,
  UploadStatus,
  UploadWarnings,
} from '../components/uploads/UploadStatus';
import { type LocalRow, useUploader } from '../components/uploads/useUploader';
import { timeLabel } from '../lib/format';

const ACCEPT = '.dcm,.dicom,application/dicom,image/jpeg,image/png,.jpg,.jpeg,.png';

const card: React.CSSProperties = {
  background: 'var(--ms-surface)',
  border: '1px solid var(--ms-border)',
  borderRadius: 12,
};

function FileIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="var(--ms-muted)"
      strokeWidth="1.8"
    >
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  );
}

function Row({ u, local, doctor }: { u: Upload | null; local: LocalRow | null; doctor: boolean }) {
  const { t } = useTranslation('upload');
  const name = local?.name ?? `${u?.kindLabel ?? t('file')}${u?.numberLabel ? ` · ${u.numberLabel}` : ''}`;
  const meta = u ? `${uploadMeta(u)} · ${timeLabel(u.createdAt)}` : sizeLabel(local?.size ?? 0);
  let action: React.ReactNode = null;
  if (u && doctor && u.studyId && u.stage !== 'uploaded' && u.stage !== 'analyzing') {
    action = <Link to={`/studies/${u.studyId}`}>{t('open')}</Link>;
  } else if (u?.studyId || u?.stage === 'uploaded') {
    action = <Link to={`/uploads/${u!.id}`}>{t('viewImage')}</Link>;
  }
  return (
    <div
      data-testid="upload-row"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '8px 14px',
        padding: '12px 16px',
        borderBottom: '1px solid var(--ms-row-border)',
      }}
    >
      <FileIcon />
      <div style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</span>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12, overflowWrap: 'anywhere' }}>{meta}</span>
        {u && <UploadReason u={u} />}
        {u && u.stage !== 'unreliable' && <UploadWarnings u={u} />}
        {local?.error && (
          <span
            style={{ color: 'var(--ms-high-fg)', fontSize: 12, overflowWrap: 'anywhere' }}
            data-testid="upload-error"
          >
            {local.error}
          </span>
        )}
      </div>
      {u ? (
        <UploadStatus u={u} short />
      ) : (
        <UploadStatus
          local={
            local?.state === 'sending'
              ? { label: t('local.sending'), tone: 'neutral' }
              : local?.state === 'cancelled'
                ? { label: t('local.cancelled'), tone: 'neutral' }
                : { label: t('local.rejected'), tone: 'high' }
          }
        />
      )}
      <span style={{ fontSize: 13, minWidth: 120, textAlign: 'right' }}>{action}</span>
    </div>
  );
}

export function UploadPage() {
  const { t } = useTranslation('upload');
  const { hasRole } = useAuth();
  const doctor = hasRole('doctor');
  const { data: cfg } = useUploadConfig();
  const { data: uploads } = useUploads();
  const uploader = useUploader(cfg?.maxUploadMb);
  const [patient, setPatient] = useState('');
  const [view, setView] = useState<'auto' | 'PA' | 'AP'>('auto');
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    void uploader.submit(
      list.map((f) => ({ blob: f, name: f.name })),
      { patientCode: patient.trim() || undefined, view, device: 'desktop' },
    );
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(e.dataTransfer.files);
  };

  const byId = new Map((uploads ?? []).map((u) => [u.id, u]));
  const shown = new Set(uploader.rows.map((r) => r.uploadId).filter(Boolean));
  const rest = (uploads ?? []).filter((u) => !shown.has(u.id));

  return (
    <>
      <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{t('title')}</h1>
        <span style={{ color: 'var(--ms-muted)' }}>{t('intro')}</span>
      </header>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            data-testid="dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            style={{
              border: `2px dashed ${over ? 'var(--ms-accent)' : '#3A4656'}`,
              borderRadius: 14,
              background: over ? 'var(--ms-surface-active)' : 'var(--ms-sidebar)',
              padding: '40px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
              textAlign: 'center',
            }}
          >
            <svg
              width="44"
              height="44"
              viewBox="0 0 24 24"
              aria-hidden
              fill="none"
              stroke="var(--ms-link)"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 15V4M7 9l5-5 5 5" />
              <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
            </svg>
            <span style={{ fontSize: 17, fontWeight: 600 }}>{t('drop')}</span>
            <span style={{ color: 'var(--ms-muted)' }}>{t('dropHint', { max: cfg?.maxUploadMb ?? 20 })}</span>
            <Button size="md" loading={uploader.busy} onClick={() => input.current?.click()}>
              {t('choose')}
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              accept={ACCEPT}
              hidden
              aria-label={t('filesAria')}
              data-testid="file-input"
              onChange={(e) => {
                add(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <PatientField
              label={t('patient.label')}
              placeholder={t('patient.placeholder')}
              value={patient}
              onChange={setPatient}
            />
            <Select
              label={t('view.label')}
              size="md"
              value={view}
              onChange={(v) => setView((v as 'auto' | 'PA' | 'AP') ?? 'auto')}
              allowDeselect={false}
              data={[
                { value: 'auto', label: t('view.auto') },
                { value: 'PA', label: t('common:viewLong.PA') },
                { value: 'AP', label: t('common:viewLong.AP') },
              ]}
              description={t('view.hint')}
            />
          </div>

          <section style={{ ...card, overflow: 'hidden' }} aria-label={t('recent')}>
            <div
              style={{ padding: '12px 16px', borderBottom: '1px solid var(--ms-border)', fontWeight: 600 }}
            >
              {t('recent')}
            </div>
            {uploader.rows.map((r) => (
              <Row
                key={r.key}
                local={r}
                u={r.uploadId ? (byId.get(r.uploadId) ?? null) : null}
                doctor={doctor}
              />
            ))}
            {rest.map((u) => (
              <Row key={u.id} local={null} u={u} doctor={doctor} />
            ))}
            {!uploader.rows.length && !rest.length && (
              <div style={{ padding: '14px 16px', color: 'var(--ms-muted)' }}>{t('recentEmpty')}</div>
            )}
          </section>
          {!doctor && <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>{t('techNote')}</span>}
          <Disclaimer />
        </div>

        <aside
          aria-label={t('phone.title')}
          style={{
            ...card,
            flex: '1 1 300px',
            maxWidth: '100%',
            boxSizing: 'border-box',
            borderRadius: 14,
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('phone.title')}</h2>
          <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{t('phone.scan')}</span>
          {cfg && <QrCode text={cfg.mobileUrl} />}
          <span
            style={{ alignSelf: 'center', color: 'var(--ms-text-soft)', fontSize: 13 }}
            data-testid="mobile-url"
          >
            {cfg?.mobileUrl}
          </span>
          {cfg && (!cfg.mobileReachable || !cfg.https) && (
            <Alert color="yellow" variant="light" title={t('phone.unreachable')}>
              {!cfg.mobileReachable ? t('phone.localhost') : t('phone.noHttps')}
              {t('phone.enableHttps')}
            </Alert>
          )}
          <div
            style={{
              borderTop: '1px solid var(--ms-border)',
              paddingTop: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 13,
              color: 'var(--ms-text-soft)',
            }}
          >
            <span style={{ fontWeight: 600, color: 'var(--ms-text)' }}>{t('phone.howTitle')}</span>
            <span>{t('phone.how1')}</span>
            <span>{t('phone.how2')}</span>
            <span>{t('phone.how3')}</span>
            <span style={{ color: 'var(--ms-muted)' }}>{t('phone.howNote')}</span>
          </div>
        </aside>
      </div>

      <ConflictModal
        conflict={uploader.pending?.conflict ?? null}
        names={uploader.pending?.names ?? []}
        onChoose={(c) => void uploader.resolve(c)}
      />
    </>
  );
}
