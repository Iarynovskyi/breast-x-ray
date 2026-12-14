import { useTranslation } from 'react-i18next';

import type { DemoTruth } from '../../api/types';
import { className, levelLabel } from '../../lib/format';
import { tone } from '../badges';

const OUTCOME_TONE = { hit: 'low', miss: 'high', false_alarm: 'mid', negative: 'neutral' } as const;

export function DemoTruthPanel({ t: truth }: { t: DemoTruth }) {
  const { t } = useTranslation('study');
  const rows = truth.rows.filter((r) => r.outcome !== 'negative');
  return (
    <section
      aria-label={t('demoTruth.title')}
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
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{t('demoTruth.title')}</h2>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12, overflowWrap: 'anywhere' }}>{truth.file}</span>
      </div>
      <span style={{ fontSize: 13 }}>
        NIH: <b>{truth.labels.join(', ') || '-'}</b>
        {truth.unmapped.length > 0 && (
          <span style={{ color: 'var(--ms-muted)' }}>
            {t('demoTruth.unmapped', { list: truth.unmapped.join(', ') })}
          </span>
        )}
      </span>
      {rows.length === 0 ? (
        <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{t('demoTruth.none')}</span>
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
                {t('demoTruth.row', {
                  name: className(r.name_en),
                  level: levelLabel(r.level),
                  truth: r.truth ? t('demoTruth.yes') : t('demoTruth.no'),
                })}
                {r.approximate ? t('demoTruth.approximate') : ''}
              </span>
              <span className="ms-tag" style={tone(OUTCOME_TONE[r.outcome])}>
                {t(`demoTruth.outcome.${r.outcome}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('demoTruth.note')}</span>
    </section>
  );
}
