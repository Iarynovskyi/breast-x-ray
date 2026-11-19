import { Alert, Button } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';

import { useUploadConfig, useUploads } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { DISCLAIMER } from '../components/Disclaimer';
import { Logo } from '../components/Logo';
import { PatientField } from '../components/uploads/PatientField';
import { UploadReason, UploadStatus } from '../components/uploads/UploadStatus';
import { useUploader } from '../components/uploads/useUploader';
import { timeLabel } from '../lib/format';
import {
  type CropRect,
  FULL,
  rectFrom,
  rememberIds,
  render,
  rotatedSize,
  storedIds,
  toJpeg,
} from '../lib/photo';

type Bitmap = CanvasImageSource & { width: number; height: number; close?: () => void };

/** Фото з орієнтацією з EXIF (як показує галерея телефона). */
async function loadPhoto(file: File): Promise<Bitmap> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* старий браузер — нижче через <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Попередній перегляд з поворотом і обрізанням прямокутником (пальцем або мишею). */
function Editor({
  photo,
  busy,
  onSend,
  onCancel,
}: {
  photo: Bitmap;
  busy: boolean;
  onSend: (blob: Blob) => void;
  onCancel: () => void;
}) {
  const [rotation, setRotation] = useState(0);
  const [crop, setCrop] = useState<CropRect>(FULL);
  const [cropping, setCropping] = useState(false);
  const [draft, setDraft] = useState<CropRect | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = rotatedSize(photo.width, photo.height, rotation);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    // прев'ю — повне повернуте зображення, рамка обрізання — поверх нього
    const pre = render(photo, rotation, FULL, 900);
    c.width = pre.width;
    c.height = pre.height;
    c.getContext('2d')?.drawImage(pre, 0, 0);
  }, [photo, rotation]);

  const point = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const shown = draft ?? crop;
  const send = async () => onSend(await toJpeg(render(photo, rotation, crop)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="photo-editor">
      <div
        style={{
          position: 'relative',
          alignSelf: 'center',
          width: '100%',
          aspectRatio: `${size.w} / ${size.h}`,
          maxHeight: '55vh',
          overflow: 'hidden',
          borderRadius: 10,
          touchAction: cropping ? 'none' : 'auto',
        }}
        onPointerDown={(e) => {
          if (!cropping) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          start.current = point(e);
          setDraft(null);
        }}
        onPointerMove={(e) => {
          if (!cropping || !start.current) return;
          setDraft(rectFrom(start.current, point(e), 0.001));
        }}
        onPointerUp={(e) => {
          if (!cropping || !start.current) return;
          const r = rectFrom(start.current, point(e));
          start.current = null;
          setDraft(null);
          if (r) {
            setCrop(r);
            setCropping(false);
          }
        }}
      >
        <canvas
          ref={canvas}
          aria-label="Попередній перегляд фото"
          data-testid="photo-preview"
          data-rotation={rotation}
          style={{ width: '100%', height: '100%', borderRadius: 10, background: '#000', display: 'block' }}
        />
        {(shown !== FULL || cropping) && (
          <div
            data-testid="crop-rect"
            style={{
              position: 'absolute',
              left: `${shown.x * 100}%`,
              top: `${shown.y * 100}%`,
              width: `${shown.w * 100}%`,
              height: `${shown.h * 100}%`,
              border: '2px solid #F4CF73',
              boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)',
              boxSizing: 'border-box',
              pointerEvents: 'none',
              borderRadius: 4,
            }}
          />
        )}
      </div>
      {cropping && (
        <span style={{ color: 'var(--ms-muted)', fontSize: 13, textAlign: 'center' }}>
          Проведіть пальцем по діагоналі, щоб обвести знімок.
        </span>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Button
          variant="default"
          size="lg"
          aria-label="Повернути на 90°"
          onClick={() => {
            setRotation((r) => (r + 90) % 360);
            setCrop(FULL);
          }}
        >
          Повернути ↻
        </Button>
        {crop === FULL ? (
          <Button variant={cropping ? 'filled' : 'default'} size="lg" onClick={() => setCropping((c) => !c)}>
            {cropping ? 'Скасувати рамку' : 'Обрізати'}
          </Button>
        ) : (
          <Button variant="default" size="lg" onClick={() => setCrop(FULL)}>
            Без обрізання
          </Button>
        )}
      </div>
      <Button size="xl" loading={busy} onClick={() => void send()}>
        Надіслати
      </Button>
      <Button variant="subtle" onClick={onCancel} disabled={busy}>
        Скасувати
      </Button>
    </div>
  );
}

/**
 * Мобільна сторінка /m (макет UploadMobile.dc.html, 390 px): номер пацієнта, «Зробити фото» (камера) або «Обрати з
 * галереї», попередній перегляд з поворотом і обрізанням, список «Надіслано з цього телефона» зі статусами.
 */
export function MobilePage() {
  const { me, logout } = useAuth();
  const { data: cfg } = useUploadConfig();
  const { data: uploads } = useUploads('mobile');
  const uploader = useUploader(cfg?.maxUploadMb);
  const [patient, setPatient] = useState('');
  const [photo, setPhoto] = useState<Bitmap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedIds] = useState<string[]>(() => storedIds());
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);

  // надіслані з цього телефона — запам'ятати (лише id)
  const sentIds = uploader.rows.map((r) => r.uploadId).filter((x): x is string => Boolean(x));
  const sentKey = sentIds.join(',');
  useEffect(() => {
    if (sentKey) rememberIds(sentKey.split(','));
  }, [sentKey]);
  const ids = [...sentIds, ...savedIds];
  const lastError = uploader.rows.find((r) => r.state === 'error')?.error ?? null;

  const pick = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setError(null);
    try {
      setPhoto(await loadPhoto(f));
    } catch {
      setError('Не вдалося відкрити фото. Спробуйте ще раз.');
    }
  };
  const mine = (uploads ?? []).filter((u) => ids.includes(u.id));

  return (
    <div
      className="ms-narrow-ok"
      style={{
        maxWidth: 480,
        width: '100%',
        minWidth: 0,
        margin: '0 auto',
        minHeight: '100vh',
        overflowWrap: 'anywhere',
        boxSizing: 'border-box',
        padding: '24px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        fontSize: 15,
      }}
    >
      <header style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Logo size={28} />
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <span style={{ fontWeight: 700 }}>Фото знімка</span>
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            {me?.user.rolesUk.join(', ')} · {me?.user.login}
          </span>
        </div>
        <Button variant="subtle" size="xs" onClick={() => void logout()}>
          Вийти
        </Button>
      </header>

      {photo ? (
        <>
          <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
            Пацієнт: {patient.trim() || 'новий'} · перевірте фото перед відправкою
          </span>
          <Editor
            photo={photo}
            busy={uploader.busy}
            onCancel={() => setPhoto(null)}
            onSend={(blob) => {
              void uploader
                .submit([{ blob, name: 'Фото з телефона.jpg' }], {
                  patientCode: patient.trim() || undefined,
                  device: 'mobile',
                  view: 'auto',
                })
                .then(() => setPhoto(null));
            }}
          />
        </>
      ) : (
        <>
          <PatientField
            size="lg"
            label="Номер пацієнта"
            placeholder="П-… (порожньо — новий пацієнт)"
            value={patient}
            onChange={setPatient}
          />
          <button
            type="button"
            onClick={() => camera.current?.click()}
            style={{
              height: 120,
              borderRadius: 16,
              border: 0,
              background: 'var(--mantine-primary-color-filled)',
              color: '#FFFFFF',
              font: 'inherit',
              fontSize: 18,
              fontWeight: 700,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: 'pointer',
            }}
          >
            <svg
              width="34"
              height="34"
              viewBox="0 0 24 24"
              aria-hidden
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            >
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            Зробити фото
          </button>
          <Button variant="default" size="lg" h={52} onClick={() => gallery.current?.click()}>
            Обрати з галереї
          </Button>
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            aria-label="Камера"
            data-testid="camera-input"
            onChange={(e) => {
              void pick(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={gallery}
            type="file"
            accept="image/*"
            hidden
            aria-label="Галерея"
            data-testid="gallery-input"
            onChange={(e) => {
              void pick(e.target.files);
              e.target.value = '';
            }}
          />
          <div
            style={{
              background: 'var(--ms-surface)',
              border: '1px solid var(--ms-border)',
              borderRadius: 12,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 13,
              color: 'var(--ms-text-soft)',
            }}
          >
            <span style={{ fontWeight: 600, color: 'var(--ms-text)' }}>Порада</span>
            <span>Телефон паралельно екрану, весь знімок у кадрі, без відблисків.</span>
          </div>
        </>
      )}

      {(error || lastError) && (
        <Alert color="red" variant="light" data-testid="mobile-error">
          {error ?? lastError}
        </Alert>
      )}

      <section
        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        aria-label="Надіслано з цього телефона"
      >
        <span style={{ fontWeight: 600, fontSize: 14 }}>Надіслано з цього телефона</span>
        {mine.length === 0 && (
          <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
            Поки нічого. Після відправки тут з'явиться стан.
          </span>
        )}
        {mine.map((u) => (
          <div
            key={u.id}
            data-testid="mobile-upload"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              minWidth: 0,
              background: 'var(--ms-surface)',
              border: '1px solid var(--ms-border)',
              borderRadius: 10,
              padding: 12,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' }}>
              <span
                style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '0 8px' }}
              >
                <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }} data-testid="mobile-upload-number">
                  {u.patientCode}
                  {u.numberLabel ? ` · ${u.numberLabel}` : ''}
                </span>
                <span
                  style={{
                    color: 'var(--ms-muted)',
                    fontSize: 12,
                    whiteSpace: 'nowrap',
                    alignSelf: 'center',
                  }}
                >
                  {timeLabel(u.createdAt)}
                </span>
              </span>
              <UploadStatus u={u} short mobile />
            </div>
            <UploadReason u={u} />
          </div>
        ))}
      </section>
      <span style={{ color: 'var(--ms-faint)', fontSize: 12, textAlign: 'center' }}>
        Результати бачить лише лікар у робочому списку. {DISCLAIMER}
      </span>
    </div>
  );
}
