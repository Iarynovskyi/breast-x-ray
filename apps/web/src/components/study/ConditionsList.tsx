import { ActionIcon, Tooltip } from '@mantine/core';
import { useState } from 'react';

import type { Prediction } from '../../api/types';
import { levelOf, pct } from '../../lib/format';
import { LevelBadge } from '../badges';
import { Later } from '../Later';

const FIRST = 4;

/** Підказка до відсотка: головне — рівень, відсоток — калібрована ймовірність (рішення від 11.11.2026). */
export const PROBABILITY_HINT =
  'Калібрована ймовірність. Рівень визначається порогом моделі для цього стану: для рідкісних станів навіть ' +
  '20–30% — це значно вище звичайної частоти';
const BAR: Record<string, string> = { likely: '#FF8A80', possible: '#F2C14E', unlikely: '#5B6676' };

/** 14 станів за спаданням ймовірності: 4 перших + «показати всі». Клік — теплова карта цього стану. */
export function ConditionsList({
  predictions,
  selected,
  onSelect,
}: {
  predictions: Prediction[];
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...predictions].sort((a, b) => b.probability - a.probability);
  const shown = all ? sorted : sorted.slice(0, FIRST);
  return (
    <section aria-label="Стани" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Стани</h2>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>рівень · клік — теплова карта</span>
      </div>
      {shown.map((p) => {
        const level = levelOf(p);
        const on = p.id === selected;
        return (
          <div
            key={p.id}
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
            </button>
            <Later phase={2} what="Згода з моделлю">
              <ActionIcon variant="default" size={34} disabled aria-label="Згоден">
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
              </ActionIcon>
            </Later>
            <Later phase={2} what="Незгода з коментарем">
              <ActionIcon variant="default" size={34} disabled aria-label="Не згоден">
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
              </ActionIcon>
            </Later>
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
          {all ? 'Згорнути' : `Показати всі ${sorted.length} станів`}
        </button>
      )}
    </section>
  );
}
