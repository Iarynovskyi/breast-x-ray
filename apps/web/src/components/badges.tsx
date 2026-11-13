import { Tooltip } from '@mantine/core';
import type { CSSProperties } from 'react';

import type { DynamicsLabel, Level, Risk, StudyStatus } from '../api/types';
import { LEVEL_UK } from '../lib/format';

type Tone = 'high' | 'mid' | 'low' | 'unrel' | 'neutral' | 'new';

export function tone(t: Tone): CSSProperties {
  return {
    color: `var(--ms-${t}-fg)`,
    background: `var(--ms-${t}-bg)`,
    borderColor: t === 'new' ? 'transparent' : `var(--ms-${t}-bd)`,
  };
}

export const RISK_UK: Record<Risk, string> = {
  high: 'Першочергово',
  mid: 'Переглянути',
  low: 'Можна відкласти',
};

/** Плашка ризику робочого списку; колір завжди дублюється текстом. */
export function RiskBadge({ risk, status }: { risk: Risk | null; status: StudyStatus }) {
  if (status === 'received' || status === 'analyzing') {
    return (
      <span className="ms-pill" style={tone('neutral')}>
        Аналіз…
      </span>
    );
  }
  if (status === 'unreliable') {
    return (
      <span className="ms-pill" style={tone('unrel')}>
        Ненадійний знімок
      </span>
    );
  }
  if (status === 'failed' || !risk) {
    return (
      <span className="ms-pill" style={tone('neutral')}>
        Без оцінки
      </span>
    );
  }
  return (
    <span className="ms-pill" style={tone(risk)} data-risk={risk}>
      {RISK_UK[risk]}
    </span>
  );
}

const LEVEL_TONE: Record<Level, Tone> = { likely: 'high', possible: 'mid', unlikely: 'neutral' };

export function LevelBadge({ level }: { level: Level }) {
  return (
    <span
      className="ms-tag"
      style={{ ...tone(LEVEL_TONE[level]), fontWeight: level === 'unlikely' ? 400 : 700, fontSize: 13 }}
    >
      {LEVEL_UK[level]}
    </span>
  );
}

export const LOW_ACCURACY_HINT =
  'Низька точність моделі для цього стану (AUROC на тестовій вибірці нижче 0,75): модель часто помиляється — ' +
  'оцінюйте за знімком, а не за рівнем.';

/** «Низька точність»: стани з test AUROC < 0.75; підказка — і в спливаючому вікні, і для читача екрана. */
export function LowAccuracyBadge({ hint = LOW_ACCURACY_HINT }: { hint?: string }) {
  return (
    <Tooltip label={hint} multiline w={300} withArrow>
      <span
        className="ms-tag"
        data-testid="low-accuracy"
        style={{ ...tone('unrel'), fontSize: 11, cursor: 'help', alignSelf: 'flex-start' }}
      >
        низька точність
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

/** Статус (макет Main.dc.html): «Новий», «В роботі · логін» (жовтий), «Переглянуто» (зелений)… */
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

export function DynamicsBadge({ label, text }: { label: DynamicsLabel; text: string }) {
  return (
    <span className="ms-tag" style={tone(DYN_TONE[label])} data-label={label}>
      {text}
    </span>
  );
}

export const SCORE_HINT =
  'Бал = 1 − P(без патологій): чим вище, тим імовірніше, що на знімку щось є. Усередині групи ризику список ' +
  'упорядковано за балом (спадання), далі — за часом надходження.';

/** «бал 0.85» з підказкою (і для читача екрана). */
export function ScoreLabel({ score }: { score: number }) {
  return (
    <Tooltip label={SCORE_HINT} multiline w={300} withArrow>
      <span data-testid="triage-score" style={{ cursor: 'help' }}>
        бал {score.toFixed(2)}
        <span className="ms-visually-hidden"> ({SCORE_HINT})</span>
      </span>
    </Tooltip>
  );
}
