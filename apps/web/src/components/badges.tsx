import { Tooltip } from '@mantine/core';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

import type { AccuracySource, DynamicsLabel, Level, Risk, StudyStatus } from '../api/types';
import { levelLabel, num } from '../lib/format';

type Tone = 'high' | 'mid' | 'low' | 'unrel' | 'neutral' | 'new';

export function tone(t: Tone): CSSProperties {
  return {
    color: `var(--ms-${t}-fg)`,
    background: `var(--ms-${t}-bg)`,
    borderColor: t === 'new' ? 'transparent' : `var(--ms-${t}-bd)`,
  };
}

export function RiskBadge({ risk, status }: { risk: Risk | null; status: StudyStatus }) {
  const { t } = useTranslation();
  if (status === 'received' || status === 'analyzing') {
    return (
      <span className="ms-pill" style={tone('neutral')}>
        {t('risk.analyzing')}
      </span>
    );
  }
  if (status === 'unreliable') {
    return (
      <span className="ms-pill" style={tone('unrel')}>
        {t('risk.unreliable')}
      </span>
    );
  }
  if (status === 'failed' || !risk) {
    return (
      <span className="ms-pill" style={tone('neutral')}>
        {t('risk.none')}
      </span>
    );
  }
  return (
    <span className="ms-pill" style={tone(risk)} data-risk={risk}>
      {t(`risk.${risk}`)}
    </span>
  );
}

const LEVEL_TONE: Record<Level, Tone> = { likely: 'high', possible: 'mid', unlikely: 'neutral' };

export function LevelBadge({ level, reassuring = false }: { level: Level; reassuring?: boolean }) {
  useTranslation();
  const t = reassuring && level !== 'unlikely' ? 'low' : LEVEL_TONE[level];
  return (
    <span
      className="ms-tag"
      data-tone={t}
      style={{ ...tone(t), fontWeight: level === 'unlikely' ? 400 : 700, fontSize: 13 }}
    >
      {levelLabel(level)}
    </span>
  );
}

export function LowAccuracyBadge({
  auroc,
  source,
}: {
  auroc: number | null | undefined;
  source: AccuracySource | null | undefined;
}) {
  const { t } = useTranslation('study');
  const hint = t('lowAccuracy.hint', {
    auroc: typeof auroc === 'number' ? num(auroc, 2) : '-',
    source: source ? t(`common:accuracySource.${source}`) : '-',
    limit: num(0.75, 2),
  });
  return (
    <Tooltip label={hint} multiline w={300} withArrow>
      <span
        className="ms-tag"
        data-testid="low-accuracy"
        style={{ ...tone('unrel'), fontSize: 11, cursor: 'help', alignSelf: 'flex-start' }}
      >
        {t('lowAccuracy.badge')}
        <span className="ms-visually-hidden">: {hint}</span>
      </span>
    </Tooltip>
  );
}

const STATUS_TONE: Record<StudyStatus, Tone> = {
  received: 'neutral',
  analyzing: 'neutral',
  done: 'new',
  unreliable: 'unrel',
  failed: 'high',
  reviewed: 'low',
};

export function StatusBadge({
  status,
  label,
  locked,
}: {
  status: StudyStatus;
  label: string;
  locked?: boolean;
}) {
  return (
    <span
      className="ms-status"
      style={tone(locked ? 'mid' : STATUS_TONE[status])}
      data-status={locked ? 'locked' : status}
    >
      {label}
    </span>
  );
}

const DYN_TONE: Record<DynamicsLabel, Tone> = {
  new: 'high',
  increased: 'mid',
  decreased: 'low',
  unchanged: 'neutral',
  not_comparable: 'unrel',
};

export function DynamicsBadge({ label }: { label: DynamicsLabel }) {
  const { t } = useTranslation('study');
  return (
    <span className="ms-tag" style={tone(DYN_TONE[label])} data-label={label}>
      {t(`dynamics.label.${label}`)}
    </span>
  );
}

export function ScoreHint() {
  const { t } = useTranslation('worklist');
  return (
    <Tooltip label={t('score.hint')} multiline w={300} withArrow>
      <span className="ms-info" tabIndex={0} role="img" aria-label={t('score.hint')} data-testid="score-hint">
        i
      </span>
    </Tooltip>
  );
}

export function ScoreLabel({ score, withHint = false }: { score: number; withHint?: boolean }) {
  const { t } = useTranslation('worklist');
  const label = (
    <span data-testid="triage-score" style={{ cursor: withHint ? 'help' : undefined, whiteSpace: 'nowrap' }}>
      {t('score.label', { score: num(score) })}
    </span>
  );
  return withHint ? (
    <Tooltip label={t('score.hint')} multiline w={300} withArrow>
      {label}
    </Tooltip>
  ) : (
    label
  );
}
