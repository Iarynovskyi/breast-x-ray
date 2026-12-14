import { useTranslation } from 'react-i18next';

import { codedErrorText } from '../../api/client';
import type { Upload, UploadStage } from '../../api/types';
import i18n, { intlLocale } from '../../i18n';
import { patientLabel, riskLabel, warningText } from '../../lib/format';
import { tone } from '../badges';

type Tone = Parameters<typeof tone>[0];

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

export function stageShort(u: Pick<Upload, 'stage' | 'risk'>, mobile = false): string {
  const t = (k: string, o: Record<string, unknown> = {}) => i18n.t(`upload:stage.${k}`, o) as string;
  switch (u.stage) {
    case 'unreliable':
      return mobile ? t('retake') : t('unreliable');
    case 'done':
      return u.risk ? t('doneRisk', { risk: riskLabel(u.risk).toLocaleLowerCase() }) : t('done');
    default:
      return t(u.stage);
  }
}

export function stageReasonText(u: Pick<Upload, 'stageReason' | 'error'>): string | null {
  if (u.stageReason) return warningText(u.stageReason);
  if (u.error) return codedErrorText(u.error);
  return null;
}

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
  useTranslation();
  const tn = u ? stageTone(u) : (local?.tone ?? 'neutral');
  const reason = u ? stageReasonText(u) : null;
  const label = u
    ? short || !reason
      ? stageShort(u, mobile)
      : `${stageShort(u, mobile)}: ${reason}`
    : (local?.label ?? '');
  return (
    <span
      className="ms-status"
      data-testid="upload-status"
      data-stage={u?.stage ?? 'local'}
      style={{ ...tone(tn), whiteSpace: 'nowrap', flexShrink: 0 }}
    >
      {label}
    </span>
  );
}

export function UploadReason({ u }: { u: Upload }) {
  useTranslation();
  const r = stageReasonText(u)?.trim();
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
      {r.charAt(0).toLocaleUpperCase() + r.slice(1)}
    </span>
  );
}

export function CheckXrayNote({ u }: { u: Pick<Upload, 'stage' | 'warnings'> }) {
  const { t } = useTranslation('upload');
  if (u.stage === 'unreliable' || !u.warnings.some((w) => w.code === 'maybe_not_xray')) return null;
  return (
    <span data-testid="check-xray" style={{ color: 'var(--ms-mid-fg)', fontSize: 12, lineHeight: 1.4 }}>
      {t('checkXray')}
    </span>
  );
}

export function UploadWarnings({ u }: { u: Upload }) {
  useTranslation();
  if (!u.warnings.length) return null;
  return (
    <ul
      data-testid="upload-warnings"
      style={{ margin: 0, paddingLeft: 18, color: 'var(--ms-unrel-fg)', fontSize: 12, lineHeight: 1.5 }}
    >
      {u.warnings.map((w) => (
        <li key={w.code}>{warningText(w)}</li>
      ))}
    </ul>
  );
}

export function sizeLabel(bytes: number): string {
  const nf = (v: number, d: number) =>
    new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: d, minimumFractionDigits: d }).format(v);
  if (bytes >= 1024 * 1024) return i18n.t('upload:size.mb', { v: nf(bytes / 1024 / 1024, 1) });
  return i18n.t('upload:size.kb', { v: nf(Math.max(1, Math.round(bytes / 1024)), 0) });
}

export const KIND_LABEL: Record<Upload['kind'], string> = { dicom: 'DICOM', jpeg: 'JPEG', png: 'PNG' };

export function uploadMeta(u: Upload): string {
  const what = u.device === 'mobile' ? i18n.t('upload:phonePhoto') : KIND_LABEL[u.kind];
  return [what, sizeLabel(u.sizeBytes), patientLabel(u.patientCode), u.numberLabel]
    .filter(Boolean)
    .join(' · ');
}
