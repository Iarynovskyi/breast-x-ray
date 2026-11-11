import { Button, Textarea, Tooltip } from '@mantine/core';
import { useState } from 'react';

import type { StudyDetail } from '../../api/types';
import { Later } from '../Later';

const REMOVED_REASON: Record<string, string> = {
  comparison: 'порівняння з попереднім знімком',
  inconsistent: 'суперечить класифікатору',
};

/** Текст моделі EN: речення, що заперечують «ймовірний» стан, підсвічуються (не видаляються). */
export function ModelText({ report }: { report: NonNullable<StudyDetail['reportEn']> }) {
  const flagged = new Map(report.flaggedSentences.map((f) => [f.index, f]));
  if (!report.sentences.length) {
    return <span style={{ color: 'var(--ms-muted)' }}>Модель не сформувала текст.</span>;
  }
  return (
    <p style={{ margin: 0 }} lang="en">
      {report.sentences.map((s, i) => {
        const f = flagged.get(i);
        return (
          <span key={i}>
            {f ? (
              <Tooltip
                label={`Суперечить класифікатору: ${f.classesUk.map((c) => c.toLowerCase()).join(', ')} — «ймовірно»`}
                withArrow
                multiline
                w={280}
              >
                <mark className="ms-flagged" data-flagged="true" tabIndex={0}>
                  {s}
                </mark>
              </Tooltip>
            ) : (
              s
            )}{' '}
          </span>
        );
      })}
    </p>
  );
}

export function Conclusion({ s }: { s: StudyDetail }) {
  const [tab, setTab] = useState<'ua' | 'en'>('ua');
  const tabStyle = (on: boolean): React.CSSProperties => ({
    height: 32,
    padding: '0 12px',
    borderRadius: 8,
    font: 'inherit',
    fontSize: 13,
    cursor: 'pointer',
    background: on ? 'var(--ms-surface-active)' : 'transparent',
    color: on ? 'var(--ms-text)' : 'var(--ms-muted)',
    border: `1px solid ${on ? '#3B5A86' : 'var(--ms-border-strong)'}`,
    fontWeight: on ? 600 : 400,
  });
  const report = s.reportEn;
  const nFlagged = report?.flaggedSentences.length ?? 0;
  const nRemoved = report?.removedSentences.length ?? 0;
  return (
    <section aria-label="Висновок" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Висновок</h2>
      <div role="tablist" style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ua'}
          style={tabStyle(tab === 'ua')}
          onClick={() => setTab('ua')}
        >
          Українською (шаблон)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'en'}
          style={tabStyle(tab === 'en')}
          onClick={() => setTab('en')}
        >
          Текст моделі (EN){nFlagged ? ` · ${nFlagged} ⚠` : ''}
        </button>
      </div>
      {tab === 'ua' ? (
        <>
          <div
            className="ms-card"
            style={{
              borderRadius: 10,
              padding: '12px 14px',
              lineHeight: 1.55,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            {s.summaryUk ? (
              s.summaryUk.split('\n').map((l) => <span key={l}>{l}</span>)
            ) : (
              <span style={{ color: 'var(--ms-muted)' }}>З’явиться після аналізу.</span>
            )}
          </div>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
            Сформовано за шаблоном з результатів класифікації.
          </span>
        </>
      ) : (
        <>
          <div
            style={{
              background: 'var(--ms-surface)',
              border: '1px dashed #4A5566',
              borderRadius: 10,
              padding: '12px 14px',
              lineHeight: 1.6,
              color: 'var(--ms-text-soft)',
            }}
          >
            {report ? (
              <ModelText report={report} />
            ) : (
              <span style={{ color: 'var(--ms-muted)' }}>Немає тексту.</span>
            )}
          </div>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
            {report?.note ?? 'Згенеровано моделлю, потребує перевірки'}.
            {nFlagged > 0 &&
              ` Підсвічено ${nFlagged} ${nFlagged === 1 ? 'речення, що суперечить' : 'речень, що суперечать'} класифікатору.`}
            {nRemoved > 0 &&
              ` Прибрано ${nRemoved} (${[...new Set(report!.removedSentences.map((r) => REMOVED_REASON[r.reason] ?? r.reason))].join(', ')}).`}
          </span>
        </>
      )}
      <Later phase={2} what="Висновок лікаря">
        <Textarea
          label="Висновок лікаря"
          placeholder="Редагування й підтвердження висновку — у фазі 2"
          rows={3}
          disabled
          style={{ width: '100%' }}
        />
      </Later>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Later phase={2} what="Підтвердження висновку">
          <Button size="md" disabled style={{ minWidth: 220 }}>
            Підтвердити висновок
          </Button>
        </Later>
        <Later phase={2} what="Експорт PDF">
          <Button size="md" variant="default" disabled>
            Експорт PDF
          </Button>
        </Later>
      </div>
    </section>
  );
}
