import { useState } from 'react';

import type { StudyDetail } from '../../api/types';
import { pct, timeLabel } from '../../lib/format';
import { DynamicsBadge } from '../badges';

const VISIBLE = 5;

/** «Динаміка»: зміна ймовірностей станів порівняно з попереднім знімком того самого пацієнта. */
export function DynamicsCard({ s }: { s: StudyDetail }) {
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
      <section aria-label="Динаміка" style={box}>
        <span style={{ fontWeight: 700 }}>Динаміка</span>
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>
          Попередніх знімків цього пацієнта немає.
        </span>
      </section>
    );
  }
  const d = s.dynamics;
  const prevWhen = timeLabel(s.previous.studyDate ?? s.previous.receivedAt);
  if (!d) {
    return (
      <section aria-label="Динаміка" style={box}>
        <span style={{ fontWeight: 700 }}>
          Динаміка порівняно з {prevWhen} ({s.previous.numberLabel})
        </span>
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>
          {s.analysis ? 'Попередній знімок ще не проаналізовано.' : 'З’явиться після аналізу.'}
        </span>
      </section>
    );
  }
  // спершу змінені (нові, посилені, зменшені), потім «не порівнюється», потім без змін
  const changed = d.rows.filter((r) => r.label !== 'unchanged');
  const rows = all ? d.rows : (changed.length ? changed : d.rows).slice(0, VISIBLE);
  return (
    <section aria-label="Динаміка" style={box}>
      <span style={{ fontWeight: 700 }}>
        Динаміка порівняно з {prevWhen} ({s.previous.numberLabel})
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
          {d.warning}
          {d.previousView && d.currentView && ` (було ${d.previousView}, зараз ${d.currentView}).`}
        </div>
      )}
      {d.previousUnreliable && (
        <span style={{ fontSize: 12, color: 'var(--ms-unrel-fg)' }}>
          Попередній знімок ненадійний — порівняння лише довідкове.
        </span>
      )}
      {changed.length === 0 && !all && (
        <span style={{ fontSize: 13, color: 'var(--ms-muted)' }}>Суттєвих змін ймовірностей немає.</span>
      )}
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <span style={{ flex: 1 }}>{r.name_uk}</span>
          <span style={{ color: 'var(--ms-muted)' }}>
            {pct(r.previous)} → {pct(r.current)}
          </span>
          <DynamicsBadge label={r.label} text={r.labelUk} />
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
        {all ? 'Лише зміни' : `Усі ${d.rows.length} станів`}
      </button>
      <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
        Порівнюються ймовірності моделі, а не самі знімки. Пороги змін (±15 п. п.) — евристика.
      </span>
    </section>
  );
}
