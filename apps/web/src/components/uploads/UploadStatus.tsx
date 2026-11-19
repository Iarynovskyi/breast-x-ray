import type { Upload, UploadStage } from '../../api/types';
import { tone } from '../badges';

type Tone = Parameters<typeof tone>[0];

/** Колір стану: аналіз — нейтральний, ненадійний — фіолетовий, помилка — червоний; «Готово» — за ризиком (лікар). */
export function stageTone(u: Pick<Upload, 'stage' | 'risk'>): Tone {
  const byStage: Record<UploadStage, Tone> = {
    uploaded: 'neutral',
    analyzing: 'neutral',
    done: 'low',
    reviewed: 'low',
    unreliable: 'unrel',
    failed: 'high',
    error: 'high',
  };
  if (u.stage === 'done' && u.risk) return u.risk;
  return byStage[u.stage];
}

/**
 * Короткий текст бейджа стану в списку. Причина (ненадійний знімок, помилка) — окремим рядком під номером
 * ({@link UploadReason}), бо довга причина в бейджі не переноситься й розширює сторінку на телефоні.
 * На телефоні ненадійний — «Перезняти»: лаборанту важлива дія.
 */
export function stageShort(u: Pick<Upload, 'stage' | 'stageLabel'>, mobile = false): string {
  switch (u.stage) {
    case 'unreliable':
      return mobile ? 'Перезняти' : 'Ненадійний';
    case 'error':
      return 'Помилка';
    case 'done':
      return u.stageLabel; // «Готово» або (лікарю) «Готово · першочергово»
    default:
      return u.stageLabel;
  }
}

/**
 * «Завантажено → Аналіз… → Готово / Ненадійний: <причина>» (тексти — з API). `short` — лише стан без причини
 * (для рядків списку, причина — в {@link UploadReason}).
 */
export function UploadStatus({
  u,
  local,
  short,
  mobile,
}: {
  u?: Upload | null;
  local?: { label: string; tone: Tone };
  short?: boolean;
  mobile?: boolean;
}) {
  const t = u ? stageTone(u) : (local?.tone ?? 'neutral');
  const label = u ? (short ? stageShort(u, mobile) : u.stageLabel) : (local?.label ?? '');
  return (
    <span
      className="ms-status"
      data-testid="upload-status"
      data-stage={u?.stage ?? 'local'}
      style={{ ...tone(t), whiteSpace: 'nowrap', flexShrink: 0 }}
    >
      {label}
    </span>
  );
}

/** Причина ненадійності / помилки окремим рядком: з переносом слів, за будь-якої довжини не ширша за рядок. */
export function UploadReason({ u }: { u: Upload }) {
  const r = u.stageReason?.trim();
  if (!r) return null;
  return (
    <span
      data-testid="upload-reason"
      style={{
        color: u.stage === 'unreliable' ? 'var(--ms-unrel-fg)' : 'var(--ms-high-fg)',
        fontSize: 12,
        lineHeight: 1.4,
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
        minWidth: 0,
      }}
    >
      {r.charAt(0).toLocaleUpperCase('uk-UA') + r.slice(1)}
    </span>
  );
}

/** Попередження про якість: лаборанту — щоб знати, що перезняти. */
export function UploadWarnings({ u }: { u: Upload }) {
  if (!u.warnings.length) return null;
  return (
    <ul
      data-testid="upload-warnings"
      style={{ margin: 0, paddingLeft: 18, color: 'var(--ms-unrel-fg)', fontSize: 12, lineHeight: 1.5 }}
    >
      {u.warnings.map((w) => (
        <li key={w.code}>{w.message}</li>
      ))}
    </ul>
  );
}

export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

export const KIND_UK: Record<Upload['kind'], string> = { dicom: 'DICOM', jpeg: 'JPEG', png: 'PNG' };

/** Опис рядка: «фото з телефона · 3,1 МБ · П-0201». */
export function uploadMeta(u: Upload): string {
  const what = u.device === 'mobile' ? 'фото з телефона' : KIND_UK[u.kind];
  return [what, sizeLabel(u.sizeBytes), u.patientCode, u.numberLabel].filter(Boolean).join(' · ');
}
