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

/** Розширення для діалогу вибору (тип усе одно перевіряє сервер — за вмістом файлу). */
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

/** Рядок списку: завантаження з сервера (+ ім'я файлу, якщо файл надіслано з цього вікна) або локальний рядок. */
function Row({ u, local, doctor }: { u: Upload | null; local: LocalRow | null; doctor: boolean }) {
  const name = local?.name ?? `${u?.kindLabel ?? 'Файл'}${u?.numberLabel ? ` · ${u.numberLabel}` : ''}`;
  const meta = u ? `${uploadMeta(u)} · ${timeLabel(u.createdAt)}` : sizeLabel(local?.size ?? 0);
  let action: React.ReactNode = null;
  if (u && doctor && u.studyId && u.stage !== 'uploaded' && u.stage !== 'analyzing') {
    action = <Link to={`/studies/${u.studyId}`}>Відкрити</Link>;
  } else if (u?.studyId || u?.stage === 'uploaded') {
    action = <Link to={`/uploads/${u!.id}`}>Переглянути знімок</Link>;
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
        {/* ненадійний / помилка: причина окремим рядком під назвою (з переносом), бейдж справа — короткий;
            «Готово» із зауваженнями — список попереджень */}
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
              ? { label: 'Надсилання…', tone: 'neutral' }
              : local?.state === 'cancelled'
                ? { label: 'Скасовано', tone: 'neutral' }
                : { label: 'Не прийнято', tone: 'high' }
          }
        />
      )}
      <span style={{ fontSize: 13, minWidth: 120, textAlign: 'right' }}>{action}</span>
    </div>
  );
}

/**
 * «Завантаження знімків» (макет Upload.dc.html): перетягування або вибір файлів DICOM / JPEG / PNG, номер пацієнта
 * для повторного знімка, проєкція, список щойно завантажених з живими статусами (SSE) і QR-код для телефона.
 * Лаборант бачить лише стан і попередження про якість; лікар — ще й ризик і перехід у картку.
 */
export function UploadPage() {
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

  // локальні рядки (з іменами файлів) зверху, далі — решта моїх завантажень з сервера
  const byId = new Map((uploads ?? []).map((u) => [u.id, u]));
  const shown = new Set(uploader.rows.map((r) => r.uploadId).filter(Boolean));
  const rest = (uploads ?? []).filter((u) => !shown.has(u.id));

  return (
    <>
      <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>Завантаження знімків</h1>
        <span style={{ color: 'var(--ms-muted)' }}>
          Для апаратів без підключення до мережі, плівкових знімків і знімків з інших лікарень. Знімки з
          апаратів, підключених до системи, надходять автоматично.
        </span>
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
            <span style={{ fontSize: 17, fontWeight: 600 }}>Перетягніть файли сюди</span>
            <span style={{ color: 'var(--ms-muted)' }}>
              DICOM, JPEG або PNG · до {cfg?.maxUploadMb ?? 20} МБ · можна кілька одразу
            </span>
            <Button size="md" loading={uploader.busy} onClick={() => input.current?.click()}>
              Обрати файли
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              accept={ACCEPT}
              hidden
              aria-label="Файли знімків"
              data-testid="file-input"
              onChange={(e) => {
                add(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <PatientField
              label="Номер пацієнта в системі (для повторного знімка)"
              placeholder="П-…, або залиште порожнім для нового"
              value={patient}
              onChange={setPatient}
            />
            <Select
              label="Проєкція"
              size="md"
              value={view}
              onChange={(v) => setView((v as 'auto' | 'PA' | 'AP') ?? 'auto')}
              allowDeselect={false}
              data={[
                { value: 'auto', label: 'Визначити автоматично' },
                { value: 'PA', label: 'PA (задньо-передня)' },
                { value: 'AP', label: 'AP (передньо-задня)' },
              ]}
              description="Для JPEG / PNG; у DICOM — з файлу"
            />
          </div>

          <section style={{ ...card, overflow: 'hidden' }} aria-label="Щойно завантажені">
            <div
              style={{ padding: '12px 16px', borderBottom: '1px solid var(--ms-border)', fontWeight: 600 }}
            >
              Щойно завантажені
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
              <div style={{ padding: '14px 16px', color: 'var(--ms-muted)' }}>
                Тут з'являться ваші завантаження і стан аналізу.
              </div>
            )}
          </section>
          {!doctor && (
            <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
              Результати аналізу бачить лише лікар у робочому списку. Тут — стан і попередження про якість
              знімка.
            </span>
          )}
          <Disclaimer />
        </div>

        <aside
          aria-label="Сфотографувати з телефона"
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
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Сфотографувати з телефона</h2>
          <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
            Відскануйте код телефоном у мережі лікарні. Фото одразу потраплять у цю чергу.
          </span>
          {cfg && <QrCode text={cfg.mobileUrl} />}
          <span
            style={{ alignSelf: 'center', color: 'var(--ms-text-soft)', fontSize: 13 }}
            data-testid="mobile-url"
          >
            {cfg?.mobileUrl}
          </span>
          {cfg && (!cfg.mobileReachable || !cfg.https) && (
            <Alert color="yellow" variant="light" title="Телефон цю адресу не відкриє">
              {!cfg.mobileReachable
                ? 'Адреса веде на цей комп’ютер (localhost). '
                : 'Без HTTPS браузер телефона не дасть увійти й відкрити камеру. '}
              Увімкніть HTTPS і задайте PUBLIC_URL з адресою сервера в мережі лікарні (infra/tls/README.md).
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
            <span style={{ fontWeight: 600, color: 'var(--ms-text)' }}>Як сфотографувати екран</span>
            <span>1. Тримайте телефон паралельно екрану.</span>
            <span>2. Весь знімок у кадрі, без країв монітора.</span>
            <span>3. Без відблисків і муару: вимкніть світло над екраном.</span>
            <span style={{ color: 'var(--ms-muted)' }}>
              Якщо фото погане, система попередить і не покаже результат.
            </span>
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
