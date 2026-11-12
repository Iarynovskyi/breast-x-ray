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

/** «Завантажено → Аналіз… → Готово / Ненадійний: <причина>» (тексти — з API). */
export function UploadStatus({ u, local }: { u?: Upload | null; local?: { label: string; tone: Tone } }) {
  const t = u ? stageTone(u) : (local?.tone ?? 'neutral');
  const label = u ? u.stageLabel : (local?.label ?? '');
  return (
    <span
      className="ms-status"
      data-testid="upload-status"
      data-stage={u?.stage ?? 'local'}
      style={{ ...tone(t), whiteSpace: 'nowrap' }}
    >
      {label}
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
