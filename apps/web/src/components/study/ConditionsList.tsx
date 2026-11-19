import { TextInput, Tooltip } from '@mantine/core';
import { useState } from 'react';

import type { Prediction, VerdictValue } from '../../api/types';
import { LEVEL_UK, levelOf, pct } from '../../lib/format';
import { LevelBadge, LowAccuracyBadge } from '../badges';
import type { DraftVerdict } from './useReview';

const FIRST = 4;

/** Підказка до відсотка: головне — рівень, відсоток — калібрована ймовірність (рішення від 11.11.2026). */
export const PROBABILITY_HINT =
  'Калібрована ймовірність. «Ймовірно» — від 50 %; «можливо» — вище порогу моделі для цього стану (для рідкісних ' +
  'станів поріг 15–30 % — це вже значно вище звичайної частоти), але менше 50 %.';
const BAR: Record<string, string> = { likely: '#FF8A80', possible: '#F2C14E', unlikely: '#5B6676' };

export interface VerdictProps {
  verdicts: Map<number, DraftVerdict>;
  /** false — лише перегляд (підтверджено, в роботі в іншого лікаря, аналіз триває). */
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
  const label = kind === 'agree' ? 'Згоден' : 'Не згоден';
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

/**
 * 14 станів за спаданням ймовірності: 4 перших + «показати всі». Клік на назву — теплова карта цього стану.
 * Праворуч — оцінка лікаря ✓ / ✗; «не згоден» відкриває необов’язковий коментар.
 */
export function ConditionsList({
  predictions,
  selected,
  onSelect,
  review,
  lowAccuracyHint,
  noFindingRule,
}: {
  predictions: Prediction[];
  lowAccuracyHint?: string;
  /** правило «Без патологій» (з api) — до легенди рівнів у підказці відсотка */
  noFindingRule?: string;
  selected: number | null;
  onSelect: (id: number) => void;
  review?: VerdictProps;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...predictions].sort((a, b) => b.probability - a.probability);
  // оцінені стани не ховаються, навіть якщо список згорнуто
  const shown = all ? sorted : sorted.filter((p, i) => i < FIRST || review?.verdicts.has(p.id));
  const rated = review ? [...review.verdicts.values()] : [];
  const legend = noFindingRule ? `${PROBABILITY_HINT} ${noFindingRule}` : PROBABILITY_HINT;
  return (
    <section aria-label="Стани" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Стани</h2>
        <Tooltip label={legend} multiline w={320} withArrow>
          <span style={{ color: 'var(--ms-muted)', fontSize: 12, cursor: 'help' }} data-testid="level-legend">
            рівень · клік — теплова карта · ваша оцінка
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
      {shown.map((p) => {
        const level = levelOf(p);
        const on = p.id === selected;
        const v = review?.verdicts.get(p.id);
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
                aria-label={`${p.name_uk}: ${LEVEL_UK[level]}, ${pct(p.probability)}${p.low_accuracy ? ', низька точність моделі' : ''}. Показати теплову карту`}
                aria-describedby={p.level_note ? `level-note-${p.id}` : undefined}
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
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                  <span style={{ fontWeight: 600 }}>{p.name_uk}</span>
                  <LevelBadge level={level} />
                  {p.level_note && (
                    <Tooltip label={p.level_note} multiline w={300} withArrow>
                      <span
                        data-testid="level-note"
                        style={{
                          color: 'var(--ms-muted)',
                          fontSize: 12,
                          cursor: 'help',
                          border: '1px solid var(--ms-border-strong)',
                          borderRadius: 8,
                          width: 16,
                          height: 16,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flex: '0 0 16px',
                        }}
                      >
                        <span aria-hidden>i</span>
                        <span className="ms-visually-hidden" id={`level-note-${p.id}`}>
                          {p.level_note}
                        </span>
                      </span>
                    </Tooltip>
                  )}
                  <span style={{ flex: 1 }} />
                  <Tooltip label={PROBABILITY_HINT} multiline w={300} withArrow>
                    <span
                      data-testid="probability"
                      style={{ color: 'var(--ms-faint)', fontSize: 11, cursor: 'help' }}
                    >
                      {pct(p.probability)}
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
                      width: pct(p.probability),
                      background: BAR[level],
                    }}
                  />
                </span>
                {/* окремим рядком: поруч із довгою назвою стану позначка насувалась на відсоток */}
                {p.low_accuracy && <LowAccuracyBadge hint={lowAccuracyHint} />}
              </button>
              {review && (
                <>
                  <VoteButton
                    kind="agree"
                    name={p.name_uk}
                    on={v?.verdict === 'agree'}
                    disabled={!review.editable}
                    onClick={() => review.onVerdict(p.id, 'agree')}
                  />
                  <VoteButton
                    kind="disagree"
                    name={p.name_uk}
                    on={v?.verdict === 'disagree'}
                    disabled={!review.editable}
                    onClick={() => review.onVerdict(p.id, 'disagree')}
                  />
                </>
              )}
            </div>
            {review && v?.verdict === 'disagree' && (
              <TextInput
                aria-label={`Коментар: ${p.name_uk}`}
                label="Чому не згодні? (необов’язково)"
                placeholder="Наприклад: це не пневмоторакс, а складка шкіри"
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
      {sorted.length > FIRST && (
        <button
          type="button"
          onClick={() => setAll(!all)}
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
          {all ? 'Згорнути малоймовірні' : `Показати всі ${sorted.length} станів`}
        </button>
      )}
    </section>
  );
}
