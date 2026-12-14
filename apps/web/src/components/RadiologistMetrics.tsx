import { useTranslation } from 'react-i18next';

import type { RadiologistMetrics as Metrics, RadiologistSet, PreviousRun } from '../api/types';
import { intlLocale } from '../i18n';
import { num, pct } from '../lib/format';

function range(ci: [number, number] | null, digits = 3): string {
  return ci ? `${num(ci[0], digits)}…${num(ci[1], digits)}` : '';
}

function signed(v: number): string {
  return new Intl.NumberFormat(intlLocale(), {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
    signDisplay: 'exceptZero',
  }).format(v);
}

function pct1(v: number): string {
  return new Intl.NumberFormat(intlLocale(), {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(v);
}

export function RadiologistMetrics({ r }: { r: Metrics }) {
  const { t } = useTranslation('about');
  const nf = (v: number) => new Intl.NumberFormat(intlLocale()).format(v);

  const sample = (s: RadiologistSet) =>
    [
      s.images ? t('radiologist.images', { count: s.images, n: nf(s.images) }) : null,
      s.studies ? t('radiologist.studies', { count: s.studies, n: nf(s.studies) }) : null,
      s.patients ? t('radiologist.patients', { count: s.patients, n: nf(s.patients) }) : null,
    ]
      .filter(Boolean)
      .join(', ');
  const vs = (p: PreviousRun | null) =>
    p
      ? t(p.deltaCi95 ? 'radiologist.vsPrevious' : 'radiologist.vsPreviousNoCi', {
          run: p.run,
          delta: signed(p.delta),
          ci: range(p.deltaCi95),
        })
      : null;
  const value = (s: RadiologistSet) =>
    [
      s.ci95
        ? t('radiologist.aurocCi', { auroc: num(s.macroAuroc, 3), ci: range(s.ci95) })
        : num(s.macroAuroc, 3),
      sample(s),
      vs(s.previous),
    ]
      .filter(Boolean)
      .join(' · ');
  const triage = r.triageTest;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="radiologist-metrics">
      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>{t('radiologist.title')}</h3>
      <span
        style={{ color: 'var(--ms-text-soft)', fontSize: 13, lineHeight: 1.5 }}
        data-testid="radiologist-why"
      >
        {t('radiologist.why')}
      </span>
      <dl className="ms-dl">
        {r.chexpert && (
          <>
            <dt>{t('radiologist.chexpert', { count: r.chexpert.classes.length })}</dt>
            <dd data-testid="radiologist-chexpert">{value(r.chexpert)}</dd>
          </>
        )}
        {r.mimic && (
          <>
            <dt>{t('radiologist.mimic', { count: r.mimic.classes.length })}</dt>
            <dd data-testid="radiologist-mimic">
              {value(r.mimic)}
              <span style={{ color: 'var(--ms-muted)' }}> · {t('radiologist.smallSample')}</span>
            </dd>
          </>
        )}
        {r.nih && (
          <>
            <dt>{t('radiologist.nih')}</dt>
            <dd data-testid="radiologist-nih">
              {[
                num(r.nih.macroAuroc10, 3),
                r.nih.images ? t('radiologist.images', { count: r.nih.images, n: nf(r.nih.images) }) : null,
                vs(r.nih.previous),
              ]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          </>
        )}
        {triage && (triage.sens98 || triage.sens95) && (
          <>
            <dt>{t('radiologist.triage')}</dt>
            <dd data-testid="radiologist-triage">
              {(
                [
                  ['0.98', triage.sens98, triage.original?.sens98],
                  ['0.95', triage.sens95, triage.original?.sens95],
                ] as const
              )
                .filter(([, p]) => p)
                .map(([target, p, orig]) =>
                  t(orig ? 'radiologist.triagePointBoth' : 'radiologist.triagePoint', {
                    target: pct(Number(target)),
                    sensitivity: pct1(p!.sensitivity),
                    original: orig ? pct1(orig.sensitivity) : '',
                    deferred: p!.deferredShare === null ? '-' : pct1(p!.deferredShare),
                  }),
                )
                .join('; ')}
              <span style={{ color: 'var(--ms-muted)' }}> · {t('radiologist.triageNote')}</span>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}
