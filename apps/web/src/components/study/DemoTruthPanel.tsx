import type { DemoTruth, TruthOutcome } from '../../api/types';
import { LEVEL_UK } from '../../lib/format';
import { tone } from '../badges';

const OUTCOME_UK: Record<TruthOutcome, string> = {
  hit: 'влучання',
  miss: 'пропуск',
  false_alarm: 'хибна тривога',
  negative: '—',
};
const OUTCOME_TONE = { hit: 'low', miss: 'high', false_alarm: 'mid', negative: 'neutral' } as const;

/**
 * «Мітки NIH (демо)»: лише з DEMO_SHOW_TRUTH=true і для знімків симулятора. Порівняння по 10 спільних станах;
 * «виявлено» = «можливо» або «ймовірно». Показуються стани з міткою NIH або з рівнем вище «малоймовірно».
 */
export function DemoTruthPanel({ t }: { t: DemoTruth }) {
  const rows = t.rows.filter((r) => r.outcome !== 'negative');
  return (
    <section
      aria-label="Мітки NIH (демо)"
      data-testid="demo-truth"
      style={{
        border: '1px dashed var(--ms-border)',
        borderRadius: 12,
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Мітки NIH (демо)</h2>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12, overflowWrap: 'anywhere' }}>{t.file}</span>
      </div>
      <span style={{ fontSize: 13 }}>
        NIH: <b>{t.labels.join(', ') || '—'}</b>
        {t.unmapped.length > 0 && (
          <span style={{ color: 'var(--ms-muted)' }}> (поза станами моделі: {t.unmapped.join(', ')})</span>
        )}
      </span>
      {rows.length === 0 ? (
        <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
          Розбіжностей немає: спільних міток немає, модель нічого не виявила.
        </span>
      ) : (
        <ul
          style={{
            margin: 0,
            padding: 0,
            listStyle: 'none',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          {rows.map((r) => (
            <li key={r.name_en} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <span style={{ flex: 1 }}>
                {r.name_uk}: модель — {LEVEL_UK[r.level]}, NIH — {r.truth ? 'є' : 'немає'}
              </span>
              <span className="ms-tag" style={tone(OUTCOME_TONE[r.outcome])}>
                {OUTCOME_UK[r.outcome]}
              </span>
            </li>
          ))}
        </ul>
      )}
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
        Лише для демонстрації: мітки NIH видобуто з текстів звітів автоматично і вони теж помиляються. У
        лікарні ця панель вимкнена (DEMO_SHOW_TRUTH).
      </span>
    </section>
  );
}
