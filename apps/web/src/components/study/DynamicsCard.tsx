import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { StudyDetail } from '../../api/types';
import { className, pct, timeLabel } from '../../lib/format';
import { DynamicsBadge } from '../badges';

const VISIBLE = 5;

export function DynamicsCard({ s }: { s: StudyDetail }) {
  const { t } = useTranslation('study');
  const [all, setAll] = useState(false);
  const box: React.CSSProperties = {
    background: 'var(--ms-surface)',
    border: '1px solid var(--ms-border)',
    borderRadius: 12,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  };
  if (!s.previous) {
    return (
      <section aria-label={t('dynamics.region')} style={box}>
        <span style={{ fontWeight: 700 }}>{t('dynamics.region')}</span>
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>{t('dynamics.noPrevious')}</span>
      </section>
    );
  }
  const d = s.dynamics;
  const prevWhen = timeLabel(s.previous.studyDate ?? s.previous.receivedAt);
  if (!d) {
    return (
      <section aria-label={t('dynamics.region')} style={box}>
        <span style={{ fontWeight: 700 }}>
          {t('dynamics.title', { when: prevWhen, number: s.previous.numberLabel })}
        </span>
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>
          {s.analysis ? t('dynamics.previousNotAnalyzed') : t('dynamics.afterAnalysis')}
        </span>
      </section>
    );
  }
  const changed = d.rows.filter((r) => r.label !== 'unchanged');
  const rows = all ? d.rows : (changed.length ? changed : d.rows).slice(0, VISIBLE);
  return (
    <section aria-label={t('dynamics.region')} style={box}>
      <span style={{ fontWeight: 700 }}>
        {t('dynamics.title', { when: prevWhen, number: s.previous.numberLabel })}
      </span>
      {d.warning && (
        <div
          role="alert"
          style={{
            background: 'var(--ms-unrel-bg)',
            border: '1px solid var(--ms-unrel-bd)',
            color: 'var(--ms-unrel-fg)',
            borderRadius: 8,
            padding: '8px 10px',
            fontSize: 13,
          }}
        >
          {t(`dynamics.warning.${d.warning}`, { defaultValue: d.warning })}
          {d.previousView &&
            d.currentView &&
            t('dynamics.views', { before: d.previousView, now: d.currentView })}
        </div>
      )}
      {d.previousUnreliable && (
        <span style={{ fontSize: 12, color: 'var(--ms-unrel-fg)' }}>{t('dynamics.previousUnreliable')}</span>
      )}
      {changed.length === 0 && !all && (
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>{t('dynamics.noChanges')}</span>
      )}
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <span style={{ flex: 1 }}>{className(r.name_en)}</span>
          <span style={{ color: 'var(--ms-muted)' }}>
            {pct(r.previous)} → {pct(r.current)}
          </span>
          <DynamicsBadge label={r.label} />
        </div>
      ))}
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
          padding: 0,
        }}
      >
        {all ? t('dynamics.onlyChanges') : t('dynamics.all', { count: d.rows.length })}
      </button>
      <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>{t('dynamics.note')}</span>
    </section>
  );
}
