import '@mantine/charts/styles.css';

import { BarChart } from '@mantine/charts';
import { Alert, Button, Skeleton, TextInput } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { errorText, useStats, verdictsCsvUrl } from '../api/client';
import type { Stats } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';
import i18n, { intlLocale } from '../i18n';
import { className, num, pct as pctFmt } from '../lib/format';

type Preset = 'today' | '7' | '30' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function presetRange(p: Exclude<Preset, 'custom'>, now = new Date()): { from: string; to: string } {
  const to = isoDate(now);
  const days = p === 'today' ? 0 : Number(p) - 1;
  const f = new Date(now);
  f.setDate(f.getDate() - days);
  return { from: isoDate(f), to };
}

const pct = (x: number | null) => (x === null ? '-' : pctFmt(x));
const minutes = (x: number | null) =>
  x === null
    ? '-'
    : x < 1
      ? i18n.t('stats:min.lt1')
      : x < 60
        ? i18n.t('stats:min.m', { m: Math.round(x) })
        : i18n.t('stats:min.h', { h: num(x / 60, 1) });
const nf = (v: number) => new Intl.NumberFormat(intlLocale()).format(v);
const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat(intlLocale(), { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );

const card: React.CSSProperties = {
  background: 'var(--ms-surface)',
  border: '1px solid var(--ms-border)',
  borderRadius: 12,
};

function Kpi({
  id,
  label,
  value,
  sub,
  tone,
  loading,
}: {
  id: string;
  label: string;
  value: string;
  sub: React.ReactNode;
  tone?: 'warn';
  loading: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        ...card,
        flex: '1 1 220px',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        borderColor: tone === 'warn' ? 'var(--ms-high-bd)' : 'var(--ms-border)',
      }}
    >
      <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{label}</span>
      {loading ? (
        <Skeleton height={30} width={90} />
      ) : (
        <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1 }} data-testid={`kpi-${id}`}>
          {value}
        </span>
      )}
      {loading ? (
        <Skeleton height={12} width="70%" />
      ) : (
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{sub}</span>
      )}
    </div>
  );
}

function DaysChart({ s }: { s: Stats }) {
  const { t } = useTranslation('stats');
  const empty = s.byDay.every((d) => d.high + d.mid + d.low + d.other === 0);
  return (
    <section aria-label={t('days.title')} style={{ ...card, flex: '3 1 480px', padding: 18, minWidth: 0 }}>
      <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>{t('days.title')}</h2>
      {empty ? (
        <span style={{ color: 'var(--ms-muted)' }}>{t('days.empty')}</span>
      ) : (
        <BarChart
          h={280}
          data={s.byDay.map((d) => ({
            day: dayLabel(d.date),
            high: d.high,
            mid: d.mid,
            low: d.low,
            other: d.other,
          }))}
          dataKey="day"
          type="stacked"
          withLegend
          legendProps={{ verticalAlign: 'top', height: 36 }}
          xAxisLabel={t('days.xAxis')}
          yAxisLabel={t('days.yAxis')}
          series={[
            { name: 'high', label: t('common:risk.high'), color: 'var(--ms-chart-high)' },
            { name: 'mid', label: t('common:risk.mid'), color: 'var(--ms-chart-mid)' },
            { name: 'low', label: t('common:risk.low'), color: 'var(--ms-chart-low)' },
            { name: 'other', label: t('days.other'), color: 'var(--ms-chart-other)' },
          ]}
          tickLine="none"
          gridAxis="y"
          yAxisProps={{ allowDecimals: false }}
          barProps={{ isAnimationActive: false }}
        />
      )}
    </section>
  );
}

function AgreementByClass({ s }: { s: Stats }) {
  const { t } = useTranslation('stats');
  return (
    <section aria-label={t('agree.title')} style={{ ...card, flex: '2 1 340px', padding: 18, minWidth: 0 }}>
      <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700 }}>{t('agree.title')}</h2>
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('agree.hint')}</span>
      {s.byClass.length === 0 ? (
        <p style={{ color: 'var(--ms-muted)', margin: '14px 0 0' }}>{t('agree.empty')}</p>
      ) : (
        <ul
          style={{
            listStyle: 'none',
            margin: '14px 0 0',
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {s.byClass.map((c) => (
            <li
              key={c.className}
              data-testid="agree-row"
              data-low={c.low}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr) auto',
                gap: 10,
                alignItems: 'center',
              }}
            >
              <span
                style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={c.className}
              >
                {className(c.className)}
              </span>
              <span
                aria-hidden
                style={{
                  height: 8,
                  borderRadius: 4,
                  background: 'var(--ms-chart-track)',
                  overflow: 'hidden',
                }}
              >
                <span
                  style={{
                    display: 'block',
                    height: '100%',
                    width: `${Math.round(c.share * 100)}%`,
                    background: c.low ? 'var(--ms-chart-weak)' : 'var(--ms-chart-agree)',
                  }}
                />
              </span>
              <span
                style={{
                  fontSize: 12,
                  whiteSpace: 'nowrap',
                  color: c.low ? 'var(--ms-chart-weak)' : 'var(--ms-muted)',
                  fontWeight: c.low ? 700 : 400,
                }}
              >
                {Math.round(c.share * 100)}% · {c.total}
                {c.low && <span className="ms-visually-hidden">{t('agree.low')}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StatsPage() {
  const { t } = useTranslation('stats');
  const { hasRole } = useAuth();
  const [preset, setPreset] = useState<Preset>('7');
  const [custom, setCustom] = useState(() => presetRange('7'));
  const range = preset === 'custom' ? custom : presetRange(preset);
  const { data: s, isLoading, isFetching, error } = useStats(range.from, range.to);
  const loading = isLoading || !s;
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to;

  const presetBtn = (p: Preset, label: string) => (
    <Button
      key={p}
      variant={preset === p ? 'filled' : 'default'}
      size="sm"
      aria-pressed={preset === p}
      onClick={() => setPreset(p)}
    >
      {label}
    </Button>
  );

  return (
    <>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{t('title')}</h1>
          <span style={{ color: 'var(--ms-muted)' }}>
            {s
              ? `${s.period.from === s.period.to ? dayLabel(s.period.from) : `${dayLabel(s.period.from)}-${dayLabel(s.period.to)}`} · `
              : ''}
            {t('fromDb')}
            {isFetching && !isLoading ? t('worklist:updating') : ''}
          </span>
        </div>
        <div
          style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}
          role="group"
          aria-label={t('period.label')}
        >
          {presetBtn('today', t('period.today'))}
          {presetBtn('7', t('period.days', { count: 7 }))}
          {presetBtn('30', t('period.days', { count: 30 }))}
          {presetBtn('custom', t('period.custom'))}
          {preset === 'custom' && (
            <>
              <TextInput
                type="date"
                size="sm"
                label={t('period.from')}
                value={custom.from}
                max={custom.to}
                onChange={(e) => setCustom({ ...custom, from: e.currentTarget.value })}
              />
              <TextInput
                type="date"
                size="sm"
                label={t('period.to')}
                value={custom.to}
                min={custom.from}
                onChange={(e) => setCustom({ ...custom, to: e.currentTarget.value })}
              />
            </>
          )}
          {hasRole('admin') && (
            <Button
              component="a"
              variant="outline"
              className="ms-btn-outline"
              size="sm"
              href={valid ? verdictsCsvUrl(range.from, range.to) : undefined}
              download
              disabled={!valid}
            >
              {t('csv')}
            </Button>
          )}
        </div>
      </header>

      {error && (
        <Alert color="red" title={t('loadError')}>
          {errorText(error)}
        </Alert>
      )}

      <section className="ms-kpi-grid" aria-label={t('kpi.region')}>
        <Kpi
          id="studies"
          loading={loading}
          label={t('kpi.studies')}
          value={s ? nf(s.studies.total) : ''}
          sub={s ? t('kpi.studiesSub', { dicom: s.studies.dicom, manual: s.studies.manual }) : ''}
        />
        <Kpi
          id="median"
          loading={loading}
          label={t('kpi.median')}
          value={s ? minutes(s.medianToReview.allMin) : ''}
          sub={
            s
              ? s.medianToReview.allCount
                ? t('kpi.medianSub', {
                    high: minutes(s.medianToReview.highMin),
                    count: s.medianToReview.allCount,
                  })
                : t('kpi.medianNone')
              : ''
          }
        />
        <Kpi
          id="deferrable"
          loading={loading}
          label={t('kpi.deferrable')}
          tone={s && s.deferrable.pathological > 0 ? 'warn' : undefined}
          value={s ? pct(s.deferrable.share) : ''}
          sub={
            s ? (
              <>
                {t('kpi.deferrableSub', { n: s.deferrable.deferrable, of: s.deferrable.analyzed })}{' '}
                <b
                  style={{ color: s.deferrable.pathological ? 'var(--ms-high-fg)' : undefined }}
                  data-testid="deferrable-pathological"
                >
                  {s.deferrable.pathological}
                </b>
                {s.deferrable.pathological > 0 && ` (${s.deferrable.pathologicalStudies.join(', ')})`}
                {s.deferrable.deferrable > 0 && t('kpi.deferrableReviewed', { count: s.deferrable.reviewed })}
              </>
            ) : (
              ''
            )
          }
        />
        <Kpi
          id="agreement"
          loading={loading}
          label={t('kpi.agreement')}
          value={s ? pct(s.agreement.share) : ''}
          sub={
            s
              ? s.agreement.total
                ? t('kpi.agreementSub', { count: s.agreement.total, n: nf(s.agreement.total) })
                : t('kpi.agreementNone')
              : ''
          }
        />
      </section>

      {s && s.studies.total === 0 && !loading && (
        <Alert color="gray" variant="light" title={t('emptyTitle')}>
          {t('emptyText')}
        </Alert>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        {loading ? (
          <>
            <Skeleton height={320} style={{ flex: '3 1 480px' }} radius={12} />
            <Skeleton height={320} style={{ flex: '2 1 340px' }} radius={12} />
          </>
        ) : (
          <>
            <DaysChart s={s} />
            <AgreementByClass s={s} />
          </>
        )}
      </div>

      {s && s.settings.length > 0 && (
        <span style={{ color: 'var(--ms-faint)', fontSize: 12 }} data-testid="stats-settings">
          {t('settings.lead')}{' '}
          {s.settings
            .map((x) =>
              t('settings.item', {
                method: t(`admin:method.${x.thresholdMethod}`, { defaultValue: x.thresholdMethod }),
                target: x.triageTarget ? pctFmt(x.triageTarget) : '-',
                count: x.studies,
              }),
            )
            .join('; ')}
          . {t('settings.note')}
        </span>
      )}
      <Disclaimer />
    </>
  );
}
