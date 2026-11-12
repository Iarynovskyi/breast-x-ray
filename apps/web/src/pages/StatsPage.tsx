import '@mantine/charts/styles.css';

import { BarChart } from '@mantine/charts';
import { Alert, Button, Skeleton, TextInput } from '@mantine/core';
import { useState } from 'react';

import { ApiError, useStats, verdictsCsvUrl } from '../api/client';
import type { Stats } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';

type Preset = 'today' | '7' | '30' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
/** Дата YYYY-MM-DD у поясі браузера (на робочих місцях лікарні — пояс лікарні). */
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

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const minutes = (x: number | null) =>
  x === null ? '—' : x < 1 ? '< 1 хв' : x < 60 ? `${Math.round(x)} хв` : `${(x / 60).toFixed(1)} год`;
const nf = new Intl.NumberFormat('uk-UA');
const dayLabel = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const METHOD_UK: Record<string, string> = { f1: 'F1', youden: 'Youden', spec90: 'специфічність 90%' };

const card: React.CSSProperties = {
  background: 'var(--ms-surface)',
  border: '1px solid var(--ms-border)',
  borderRadius: 12,
};

function Kpi({
  label,
  value,
  sub,
  tone,
  loading,
}: {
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
        <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1 }} data-testid={`kpi-${label}`}>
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
  const empty = s.byDay.every((d) => d.high + d.mid + d.low + d.other === 0);
  return (
    <section
      aria-label="Надходження за днями і ризиком"
      style={{ ...card, flex: '3 1 520px', padding: 18, minWidth: 0 }}
    >
      <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Надходження за днями і ризиком</h2>
      {empty ? (
        <span style={{ color: 'var(--ms-muted)' }}>За цей період досліджень не надходило.</span>
      ) : (
        <BarChart
          h={260}
          data={s.byDay.map((d) => ({
            day: dayLabel(d.date),
            Першочергово: d.high,
            Переглянути: d.mid,
            'Можна відкласти': d.low,
            'Ненадійні / без аналізу': d.other,
          }))}
          dataKey="day"
          type="stacked"
          withLegend
          legendProps={{ verticalAlign: 'top', height: 36 }}
          series={[
            { name: 'Першочергово', color: 'var(--ms-chart-high)' },
            { name: 'Переглянути', color: 'var(--ms-chart-mid)' },
            { name: 'Можна відкласти', color: 'var(--ms-chart-low)' },
            { name: 'Ненадійні / без аналізу', color: 'var(--ms-chart-other)' },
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
  return (
    <section
      aria-label="Згода лікарів по станах"
      style={{ ...card, flex: '2 1 360px', padding: 18, minWidth: 0 }}
    >
      <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700 }}>Згода лікарів по станах</h2>
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
        Частка оцінок «згоден». Мала згода (нижче 85%) — сигнал перевірити модель на цьому стані.
      </span>
      {s.byClass.length === 0 ? (
        <p style={{ color: 'var(--ms-muted)', margin: '14px 0 0' }}>
          За цей період лікарі ще не оцінювали стани.
        </p>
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
                {c.nameUk}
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
                {c.low && <span className="ms-visually-hidden"> (мала згода)</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Статистика (лікар і адміністратор; макет Stats.dc.html). Усе — з БД за вибраний період (дні в поясі лікарні).
 * Головна метрика безпеки сортування — відкладені («можна відкласти»), у яких лікар побачив патологію.
 */
export function StatsPage() {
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
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>Статистика</h1>
          <span style={{ color: 'var(--ms-muted)' }}>
            {s
              ? `${s.period.from === s.period.to ? dayLabel(s.period.from) : `${dayLabel(s.period.from)} – ${dayLabel(s.period.to)}`} · `
              : ''}
            дані з бази системи{isFetching && !isLoading ? ' · оновлення…' : ''}
          </span>
        </div>
        <div
          style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}
          role="group"
          aria-label="Період"
        >
          {presetBtn('today', 'Сьогодні')}
          {presetBtn('7', '7 днів')}
          {presetBtn('30', '30 днів')}
          {presetBtn('custom', 'Свій період')}
          {preset === 'custom' && (
            <>
              <TextInput
                type="date"
                size="sm"
                label="Від"
                value={custom.from}
                max={custom.to}
                onChange={(e) => setCustom({ ...custom, from: e.currentTarget.value })}
              />
              <TextInput
                type="date"
                size="sm"
                label="До"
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
              size="sm"
              href={valid ? verdictsCsvUrl(range.from, range.to) : undefined}
              download
              disabled={!valid}
            >
              Експорт CSV оцінок
            </Button>
          )}
        </div>
      </header>

      {error && (
        <Alert color="red" title="Не вдалося завантажити статистику">
          {error instanceof ApiError
            ? error.message
            : 'Сервер недоступний. Перевірте підключення і спробуйте ще раз.'}
        </Alert>
      )}

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }} aria-label="Підсумки за період">
        <Kpi
          loading={loading}
          label="Досліджень"
          value={s ? nf.format(s.studies.total) : ''}
          sub={s ? `з них з апарата ${s.studies.dicom}, вручну ${s.studies.manual}` : ''}
        />
        <Kpi
          loading={loading}
          label="Медіана до перегляду"
          value={s ? minutes(s.medianToReview.allMin) : ''}
          sub={
            s
              ? s.medianToReview.allCount
                ? `першочергові — ${minutes(s.medianToReview.highMin)} · підтверджено ${s.medianToReview.allCount}`
                : 'ще жодного підтвердженого висновку'
              : ''
          }
        />
        <Kpi
          loading={loading}
          label="«Можна відкласти»"
          tone={s && s.deferrable.pathological > 0 ? 'warn' : undefined}
          value={s ? pct(s.deferrable.share) : ''}
          sub={
            s ? (
              <>
                {s.deferrable.deferrable} з {s.deferrable.analyzed} · лікар знайшов патологію:{' '}
                <b
                  style={{ color: s.deferrable.pathological ? 'var(--ms-high-fg)' : undefined }}
                  data-testid="deferrable-pathological"
                >
                  {s.deferrable.pathological}
                </b>
                {s.deferrable.pathological > 0 && ` (${s.deferrable.pathologicalStudies.join(', ')})`}
                {s.deferrable.deferrable > 0 && ` (оцінено лікарем ${s.deferrable.reviewed})`}
              </>
            ) : (
              ''
            )
          }
        />
        <Kpi
          loading={loading}
          label="Згода лікарів з моделлю"
          value={s ? pct(s.agreement.share) : ''}
          sub={
            s
              ? s.agreement.total
                ? `по ${nf.format(s.agreement.total)} оцінках станів`
                : 'оцінок ще немає'
              : ''
          }
        />
      </section>

      {s && s.studies.total === 0 && !loading && (
        <Alert color="gray" variant="light" title="За цей період досліджень немає">
          Оберіть інший період. Числа рахуються лише з досліджень, що надійшли в систему, — демо-даних тут
          немає.
        </Alert>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        {loading ? (
          <>
            <Skeleton height={320} style={{ flex: '3 1 520px' }} radius={12} />
            <Skeleton height={320} style={{ flex: '2 1 360px' }} radius={12} />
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
          Оцінено з налаштуваннями:{' '}
          {s.settings
            .map(
              (x) =>
                `пороги ${METHOD_UK[x.thresholdMethod] ?? x.thresholdMethod}, ціль сортування ${x.triageTarget ? `${Math.round(x.triageTarget * 100)}%` : '—'} — ${x.studies}`,
            )
            .join('; ')}
          . «Можна відкласти» вважається патологічним, якщо лікар не погодився з «Без патологій» або погодився
          з будь-якою патологією рівня «ймовірно» / «можливо».
        </span>
      )}
      <Disclaimer />
    </>
  );
}
