import type { StudyDetail } from '../../api/types';
import { levelOf } from '../../lib/format';
import { RISK_UK, ScoreLabel } from '../badges';

const NOT_FINDINGS = new Set(['No Finding', 'Support Devices']);

function Warn() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 3l10 18H2z" />
      <path d="M12 10v5M12 18v.5" />
    </svg>
  );
}

/** Блок сортування: ризик, бал, поріг і ціль чутливості, якість знімка. */
export function TriageCard({ s }: { s: StudyDetail }) {
  const a = s.analysis;
  let tone: 'high' | 'mid' | 'low' | 'unrel' | 'neutral' = 'neutral';
  let title = 'Аналіз…';
  if (s.status === 'failed') {
    title = 'Аналіз не вдався';
  } else if (s.status === 'unreliable') {
    tone = 'unrel';
    title = 'Ненадійний знімок';
  } else if (s.risk) {
    tone = s.risk;
    title = RISK_UK[s.risk];
  }
  const t = a?.triage;
  const warnings = a?.inputWarnings ?? [];
  // «переглянути», але жодного стану «можливо» / «ймовірно»: бал вище порогу, тож норму модель не підтверджує
  const noClearFindings =
    s.risk === 'mid' &&
    s.status === 'done' &&
    !(a?.predictions ?? []).some((p) => !NOT_FINDINGS.has(p.name_en) && levelOf(p) !== 'unlikely');
  return (
    <section
      aria-label="Сортування"
      style={{
        background: tone === 'high' ? 'var(--ms-high-card)' : `var(--ms-${tone}-bg)`,
        border: `1px solid var(--ms-${tone}-bd)`,
        borderRadius: 12,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: `var(--ms-${tone}-fg)` }}>
        {(tone === 'high' || tone === 'unrel') && <Warn />}
        <span style={{ fontWeight: 700, fontSize: 16 }}>{title}</span>
        <div style={{ flex: 1 }} />
        {t && s.status !== 'unreliable' && (
          <span style={{ fontSize: 13 }}>
            <ScoreLabel score={t.score} />
          </span>
        )}
      </div>
      {s.status === 'failed' && (
        <span style={{ fontSize: 13 }}>{s.error ?? 'Помилка аналізу'}. Перегляньте знімок без моделі.</span>
      )}
      {(s.status === 'received' || s.status === 'analyzing') && (
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>
          Знімок прийнято, модель аналізує його. Результат з’явиться сам.
        </span>
      )}
      {t && s.status !== 'unreliable' && (
        <span style={{ fontSize: 13, color: 'var(--ms-text-soft)' }}>
          Поріг «можна відкласти» {t.threshold.toFixed(2)}
          {t.targetSensitivity ? ` (чутливість ${Math.round(t.targetSensitivity * 100)}%)` : ''}.
        </span>
      )}
      {/* чому такий ризик — рахує api тим самим правилом (analysis/risk.ts) */}
      {s.riskReason && (
        <span style={{ fontSize: 13, fontWeight: 600 }} data-testid="risk-reason">
          {s.riskReason}
        </span>
      )}
      {noClearFindings && (
        <span style={{ fontSize: 13, fontWeight: 600 }}>
          Явних знахідок немає, але норма не підтверджена.
        </span>
      )}
      {a && (
        <span style={{ fontSize: 13, color: 'var(--ms-text-soft)' }}>
          {warnings.length === 0 ? 'Якість знімка: без зауважень.' : 'Якість знімка:'}
        </span>
      )}
      {warnings.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--ms-text-soft)' }}>
          {warnings.map((w) => (
            <li key={w.code}>
              {w.message}
              {w.severity === 'severe' ? ' (критично)' : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
