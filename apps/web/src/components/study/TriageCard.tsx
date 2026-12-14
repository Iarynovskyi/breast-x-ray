import { useTranslation } from 'react-i18next';

import { codedErrorText, useModelDown } from '../../api/client';
import type { StudyDetail } from '../../api/types';
import { levelOf, num, pct, warningText } from '../../lib/format';
import { riskReasonText } from '../../lib/rules';
import { ScoreLabel } from '../badges';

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

export function TriageCard({ s }: { s: StudyDetail }) {
  const modelDown = useModelDown();
  const { t: tr } = useTranslation('study');
  const a = s.analysis;
  let tone: 'high' | 'mid' | 'low' | 'unrel' | 'neutral' = 'neutral';
  let title = tr('common:risk.analyzing');
  if (s.status === 'failed') {
    title = tr('triage.failed');
  } else if (s.status === 'unreliable') {
    tone = 'unrel';
    title = tr('common:risk.unreliable');
  } else if (s.risk) {
    tone = s.risk;
    title = tr(`common:risk.${s.risk}`);
  }
  const t = a?.triage;
  const reason = riskReasonText(s.riskReason);
  const checkXray =
    s.status !== 'unreliable' && (a?.inputWarnings ?? []).some((w) => w.code === 'maybe_not_xray');
  const warnings = (a?.inputWarnings ?? []).filter((w) => !(checkXray && w.code === 'maybe_not_xray'));
  const noClearFindings =
    s.risk === 'mid' &&
    s.status === 'done' &&
    !(a?.predictions ?? []).some((p) => !NOT_FINDINGS.has(p.name_en) && levelOf(p) !== 'unlikely');
  return (
    <section
      aria-label={tr('triage.region')}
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
            <ScoreLabel score={t.score} withHint />
          </span>
        )}
      </div>
      {s.status === 'failed' && (
        <span style={{ fontSize: 13 }}>
          {tr('triage.failedText', { error: s.error ? codedErrorText(s.error) : tr('common:status.failed') })}
        </span>
      )}
      {checkXray && (
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ms-mid-fg)' }} data-testid="check-xray">
          {tr('triage.checkXray')}
        </span>
      )}
      {(s.status === 'received' || s.status === 'analyzing') && (
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }} data-testid="triage-waiting">
          {modelDown ? tr('triage.modelDown') : tr('triage.analyzing')}
        </span>
      )}
      {t && s.status !== 'unreliable' && (
        <span style={{ fontSize: 13, color: 'var(--ms-text-soft)' }}>
          {t.targetSensitivity
            ? tr('triage.thresholdSens', { threshold: num(t.threshold), sens: pct(t.targetSensitivity) })
            : tr('triage.threshold', { threshold: num(t.threshold) })}
        </span>
      )}
      {reason && (
        <span style={{ fontSize: 13, fontWeight: 600 }} data-testid="risk-reason">
          {reason}
        </span>
      )}
      {noClearFindings && (
        <span style={{ fontSize: 13, fontWeight: 600 }}>{tr('triage.noClearFindings')}</span>
      )}
      {a && (
        <span style={{ fontSize: 13, color: 'var(--ms-text-soft)' }}>
          {warnings.length === 0 ? tr('triage.qualityOk') : tr('triage.quality')}
        </span>
      )}
      {warnings.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--ms-text-soft)' }}>
          {warnings.map((w) => (
            <li key={w.code}>
              {warningText(w)}
              {w.severity === 'severe' ? tr('triage.severe') : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
