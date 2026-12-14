import { TextInput, Tooltip } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Prediction, VerdictValue } from '../../api/types';
import { className, levelLabel, levelOf, pct } from '../../lib/format';
import { levelNoteText } from '../../lib/rules';
import { LevelBadge, LowAccuracyBadge } from '../badges';
import type { DraftVerdict } from './useReview';

const BAR: Record<string, string> = { likely: '#FF8A80', possible: '#F2C14E', unlikely: '#5B6676' };

export function isMain(p: Prediction): boolean {
  if (p.covered_by?.length) return false;
  const level = levelOf(p);
  return (
    Boolean(p.affects_risk) || level === 'likely' || (level === 'possible' && p.name_en !== 'No Finding')
  );
}

export interface VerdictProps {
  verdicts: Map<number, DraftVerdict>;
  editable: boolean;
  onVerdict: (classId: number, verdict: VerdictValue | null) => void;
  onComment: (classId: number, comment: string) => void;
}

function VoteButton({
  kind,
  on,
  disabled,
  name,
  onClick,
}: {
  kind: VerdictValue;
  on: boolean;
  disabled: boolean;
  name: string;
  onClick: () => void;
}) {
  const fg = kind === 'agree' ? 'var(--ms-low-fg)' : 'var(--ms-high-fg)';
  const bg = kind === 'agree' ? 'var(--ms-low-bg)' : 'var(--ms-high-bg)';
  const { t } = useTranslation('study');
  const label = kind === 'agree' ? t('verdict.agree') : t('verdict.disagree');
  return (
    <button
      type="button"
      aria-label={`${label}: ${name}`}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      title={label}
      style={{
        width: 34,
        height: 34,
        flex: '0 0 34px',
        borderRadius: 8,
        cursor: disabled ? 'default' : 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: on ? bg : 'transparent',
        color: on ? fg : 'var(--ms-faint)',
        border: `1px solid ${on ? fg : 'var(--ms-border-strong)'}`,
        opacity: disabled && !on ? 0.45 : 1,
      }}
    >
      {kind === 'agree' ? (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M5 12l5 5 9-10" />
        </svg>
      ) : (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      )}
    </button>
  );
}

export function ConditionsList({
  predictions,
  selected,
  onSelect,
  review,
  noFindingRule,
}: {
  predictions: Prediction[];
  noFindingRule?: string;
  selected: number | null;
  onSelect: (id: number) => void;
  review?: VerdictProps;
}) {
  const { t } = useTranslation('study');
  const [all, setAll] = useState(false);
  const sorted = [...predictions].sort(
    (a, b) =>
      (levelOf(b) === 'likely' ? 1 : 0) - (levelOf(a) === 'likely' ? 1 : 0) || b.probability - a.probability,
  );
  const main = sorted.filter(isMain);
  const shown = all ? sorted : sorted.filter((p) => isMain(p) || review?.verdicts.has(p.id));
  const rated = review ? [...review.verdicts.values()] : [];
  const legend = [t('conditions.probabilityHint'), noFindingRule].filter(Boolean).join(' ');
  return (
    <section aria-label={t('conditions.region')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{t('conditions.title')}</h2>
        <Tooltip label={legend} multiline w={320} withArrow>
          <span style={{ color: 'var(--ms-muted)', fontSize: 12, cursor: 'help' }} data-testid="level-legend">
            {t('conditions.legend')}
            <span className="ms-visually-hidden">. {legend}</span>
          </span>
        </Tooltip>
        <span style={{ flex: 1 }} />
        {review && rated.length > 0 && (
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }} data-testid="verdict-count">
            ✓ {rated.filter((v) => v.verdict === 'agree').length} · ✗{' '}
            {rated.filter((v) => v.verdict === 'disagree').length}
          </span>
        )}
      </div>
      {!all && main.length === 0 && (
        <span style={{ color: 'var(--ms-muted)', fontSize: 13 }} data-testid="no-main-findings">
          {t('conditions.noMain')}
        </span>
      )}
      {shown.map((p) => {
        const level = levelOf(p);
        const on = p.id === selected;
        const v = review?.verdicts.get(p.id);
        const name = className(p.name_en);
        const note = levelNoteText(p.level_note);
        const relative = level === 'possible' && p.relative ? p.relative : null;
        const relText = relative
          ? relative >= 10
            ? t('common:relative.max')
            : t('common:relative.times', { x: relative })
          : null;
        const probHint = relative
          ? t('common:relative.hint', { pct: pct(p.probability), prev: pct(p.prevalence ?? 0) })
          : t('conditions.probabilityHint');
        return (
          <div key={p.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div
              data-testid={`condition-${p.id}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: 10,
                borderRadius: 10,
                background: on ? 'var(--ms-surface-active)' : 'var(--ms-surface)',
                border: `1px solid ${on ? '#3B5A86' : 'var(--ms-border)'}`,
              }}
            >
              <button
                type="button"
                aria-pressed={on}
                aria-label={t('conditions.buttonLabel', {
                  name,
                  level: levelLabel(level),
                  pct: pct(p.probability),
                  low: p.low_accuracy ? t('conditions.lowAccuracyAria') : '',
                })}
                aria-describedby={note ? `level-note-${p.id}` : undefined}
                onClick={() => onSelect(p.id)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  background: 'transparent',
                  border: 0,
                  padding: 0,
                  color: 'inherit',
                  font: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minWidth: 0 }}>
                  <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
                  <LevelBadge level={level} reassuring={p.name_en === 'No Finding'} />
                  {note && (
                    <Tooltip label={note} multiline w={300} withArrow>
                      <span data-testid="level-note" className="ms-info">
                        <span aria-hidden>i</span>
                        <span className="ms-visually-hidden" id={`level-note-${p.id}`}>
                          {note}
                        </span>
                      </span>
                    </Tooltip>
                  )}
                  <span style={{ flex: 1 }} />
                  <Tooltip label={probHint} multiline w={300} withArrow>
                    <span
                      data-testid={relText ? 'relative' : 'probability'}
                      style={{
                        color: relText ? 'var(--ms-mid-fg)' : 'var(--ms-faint)',
                        fontSize: relText ? 12 : 11,
                        cursor: 'help',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {relText ?? pct(p.probability)}
                    </span>
                  </Tooltip>
                </span>
                <span
                  style={{
                    display: 'block',
                    height: 4,
                    background: 'var(--ms-border)',
                    borderRadius: 2,
                    width: '100%',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      height: 4,
                      borderRadius: 2,
                      width: `${Math.round(p.probability * 100)}%`,
                      background:
                        p.name_en === 'No Finding' && level !== 'unlikely' ? 'var(--ms-low-fg)' : BAR[level],
                    }}
                  />
                </span>
                {p.low_accuracy && <LowAccuracyBadge auroc={p.auroc} source={p.auroc_source} />}
              </button>
              {review && (
                <>
                  <VoteButton
                    kind="agree"
                    name={name}
                    on={v?.verdict === 'agree'}
                    disabled={!review.editable}
                    onClick={() => review.onVerdict(p.id, 'agree')}
                  />
                  <VoteButton
                    kind="disagree"
                    name={name}
                    on={v?.verdict === 'disagree'}
                    disabled={!review.editable}
                    onClick={() => review.onVerdict(p.id, 'disagree')}
                  />
                </>
              )}
            </div>
            {review && v?.verdict === 'disagree' && (
              <TextInput
                aria-label={t('verdict.commentAria', { name })}
                label={t('verdict.commentLabel')}
                placeholder={t('verdict.commentPlaceholder')}
                value={v.comment}
                readOnly={!review.editable}
                maxLength={500}
                onChange={(e) => review.onComment(p.id, e.currentTarget.value)}
                styles={{ label: { fontSize: 12, color: 'var(--ms-muted)', fontWeight: 400 } }}
                style={{ paddingLeft: 10 }}
              />
            )}
          </div>
        );
      })}
      {sorted.length > main.length && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          aria-expanded={all}
          data-testid="toggle-all-conditions"
          style={{
            alignSelf: 'flex-start',
            background: 'transparent',
            border: 0,
            color: 'var(--ms-link)',
            font: 'inherit',
            fontSize: 13,
            cursor: 'pointer',
            padding: '4px 0',
          }}
        >
          {all ? t('conditions.collapse') : t('conditions.showAll', { count: sorted.length })}
        </button>
      )}
    </section>
  );
}
