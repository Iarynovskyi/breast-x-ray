import { Alert, Button, Checkbox, Pagination, Skeleton, TextInput, Tooltip } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { errorText, useStudies, useSummary } from '../api/client';
import type { LiveState } from '../api/events';
import type { Risk, StudiesSummary, StudyListItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { RiskBadge, ScoreHint, ScoreLabel, StatusBadge } from '../components/badges';
import { Disclaimer } from '../components/Disclaimer';
import i18n from '../i18n';
import {
  agoLabel,
  className,
  classNameLower,
  levelLabel,
  sourceLabel,
  statusLabel,
  timeLabel,
  viewLabel,
  warningText,
  patientLabel,
} from '../lib/format';

type Queue = 'main' | 'unreliable';
const PAGE_SIZE = 50;

export function minutesLabel(min: number | null | undefined): string {
  if (min === null || min === undefined) return '-';
  const m = Math.round(min);
  if (m < 60) return i18n.t('worklist:minutes', { m });
  return i18n.t('worklist:hoursMinutes', { h: Math.floor(m / 60), m: String(m % 60).padStart(2, '0') });
}

const HIDE_KEY = 'mediscan.hideReviewed';
function readHide(): boolean {
  try {
    return window.localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}
function writeHide(v: boolean): void {
  try {
    window.localStorage.setItem(HIDE_KEY, v ? '1' : '0');
  } catch {}
}

function SummaryCards({ summary, doctor }: { summary: StudiesSummary | undefined; doctor: boolean }) {
  const { t } = useTranslation('worklist');
  if (!doctor) {
    return (
      <>
        <SummaryCard label={t('summary.last24h')} value={summary?.last24h ?? '-'} />
        <SummaryCard label={t('summary.pending')} value={summary?.pending ?? '-'} />
        <SummaryCard label={t('summary.reviewed24h')} value={summary?.reviewed24h ?? '-'} />
        <SummaryCard label={t('summary.unreliable')} value={summary?.unreliable ?? '-'} />
      </>
    );
  }
  return (
    <>
      <SummaryCard label={t('summary.last24h')} value={summary?.last24h ?? '-'} />
      <SummaryCard label={t('summary.highUnreviewed')} value={summary?.byRisk?.high ?? '-'} tone="high" />
      <SummaryCard
        label={t('summary.median')}
        value={minutesLabel(summary?.medianToReviewHighMin)}
        hint={
          summary?.medianToReviewHighCount
            ? t('summary.medianHint', { count: summary.medianToReviewHighCount })
            : t('summary.medianNone')
        }
      />
      <SummaryCard label={t('common:risk.low')} value={summary?.byRisk?.low ?? '-'} />
    </>
  );
}

function SummaryCard({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: number | string;
  tone?: 'high';
  hint?: string;
}) {
  return (
    <div
      className="ms-card"
      style={{
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        borderColor: tone === 'high' ? 'var(--ms-high-bd)' : undefined,
      }}
    >
      <span style={{ color: tone === 'high' ? 'var(--ms-high-fg)' : 'var(--ms-muted)', fontSize: 13 }}>
        {label}
      </span>
      <span
        style={{ fontSize: 26, fontWeight: 700, color: tone === 'high' ? 'var(--ms-high-fg)' : undefined }}
      >
        {value}
      </span>
      {hint && <span style={{ color: 'var(--ms-faint)', fontSize: 11 }}>{hint}</span>}
    </div>
  );
}

export function findingsText(s: StudyListItem): string {
  const t = (k: string, o: Record<string, unknown> = {}) => i18n.t(`worklist:findings.${k}`, o) as string;
  if (s.status === 'received' || s.status === 'analyzing') return t('analyzing');
  if (s.status === 'failed') return t('failed');
  if (s.status === 'unreliable') {
    const severe = s.warnings.filter((w) => w.severity === 'severe');
    const msgs = (severe.length ? severe : s.warnings).map((w) => warningText(w).replace(/[.\s]+$/, ''));
    return msgs.length ? t('unreliable', { reasons: msgs.join('; ') }) : t('unreliableNoReason');
  }
  if (!s.findings.length) {
    return s.risk === 'mid' ? t('noClear') : t('none');
  }
  return s.findings
    .map((f, i) => `${i === 0 ? className(f.name_en) : classNameLower(f.name_en)} (${levelLabel(f.level)})`)
    .join(', ');
}

function Findings({ s }: { s: StudyListItem }) {
  const { t } = useTranslation('worklist');
  const text = findingsText(s);
  const more = s.findingsMore ?? 0;
  const full = more ? `${text} ${t('findings.more', { count: more })}` : text;
  return (
    <Tooltip label={full} multiline w={360} withArrow openDelay={300}>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }} data-testid="findings">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
          {text}
        </span>
        {more > 0 && (
          <span
            className="ms-tag"
            style={{ flexShrink: 0, color: 'var(--ms-muted)' }}
            data-testid="findings-more"
          >
            +{more}
          </span>
        )}
      </span>
    </Tooltip>
  );
}

function Row({ s, onOpen }: { s: StudyListItem; onOpen?: () => void }) {
  const { t } = useTranslation('worklist');
  if (!onOpen) {
    return (
      <tr aria-label={`${patientLabel(s.patientCode)} ${s.numberLabel}`} style={{ cursor: 'default' }}>
        <td>
          <span style={{ fontWeight: 600 }}>
            {patientLabel(s.patientCode)} · {s.numberLabel}
          </span>
        </td>
        <td style={{ color: 'var(--ms-text-soft)', whiteSpace: 'nowrap' }}>
          {timeLabel(s.receivedAt)}
          {agoLabel(s.receivedAt) && (
            <span style={{ color: 'var(--ms-muted)' }}> · {agoLabel(s.receivedAt)}</span>
          )}
        </td>
        <td style={{ color: 'var(--ms-text-soft)' }}>{sourceLabel(s.source)}</td>
        <td style={{ color: 'var(--ms-text-soft)' }}>{viewLabel(s)}</td>
        <td>
          <StatusBadge status={s.status} label={statusLabel(s, true)} locked={Boolean(s.lock)} />
        </td>
      </tr>
    );
  }
  return (
    <tr
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
      }}
      aria-label={`${patientLabel(s.patientCode)} ${s.numberLabel}`}
      style={s.reviewed ? { opacity: 0.72 } : undefined}
    >
      <td>
        <div className="ms-risk-cell">
          <RiskBadge risk={s.risk} status={s.status} />
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            {s.triage && s.status !== 'unreliable' ? (
              <ScoreLabel score={s.triage.score} />
            ) : s.status === 'unreliable' ? (
              t('notScored')
            ) : (
              '-'
            )}
          </span>
        </div>
      </td>
      <td>
        <div className="ms-patient-cell">
          <span style={{ fontWeight: 600 }}>
            {patientLabel(s.patientCode)} · {s.numberLabel}
          </span>
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            {viewLabel(s)} · {s.hasPrevious ? t('hasPrevious') : t('firstImage')}
          </span>
        </div>
      </td>
      <td style={{ color: 'var(--ms-text-soft)', whiteSpace: 'nowrap' }}>
        {timeLabel(s.receivedAt)}
        {agoLabel(s.receivedAt) && (
          <span className="ms-ago" style={{ color: 'var(--ms-muted)' }}>
            {' '}
            · {agoLabel(s.receivedAt)}
          </span>
        )}
      </td>
      <td className="ms-col-source" style={{ color: 'var(--ms-text-soft)' }}>
        {sourceLabel(s.source)}
      </td>
      <td className="ms-col-findings">
        <Findings s={s} />
      </td>
      <td>
        <StatusBadge status={s.status} label={statusLabel(s)} locked={Boolean(s.lock)} />
        {s.reviewed && s.reviewedBy && (
          <div style={{ color: 'var(--ms-muted)', fontSize: 12, marginTop: 3 }}>{s.reviewedBy}</div>
        )}
      </td>
      <td className="ms-col-open" style={{ textAlign: 'right' }}>
        <a
          href={`/studies/${s.id}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpen();
          }}
          style={{ fontWeight: 600, textDecoration: 'none' }}
        >
          {t('open')}
        </a>
      </td>
    </tr>
  );
}

export function WorklistPage({ live }: { live: LiveState }) {
  const { t } = useTranslation('worklist');
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const doctor = hasRole('doctor');
  const [queue, setQueue] = useState<Queue>('main');
  const [risk, setRisk] = useState<Risk | undefined>();
  const [search, setSearch] = useState('');
  const [hideReviewed, setHideReviewed] = useState(readHide);
  const [debounced] = useDebouncedValue(search, 300);
  const [page, setPage] = useState(1);
  const { data: summary } = useSummary();
  const { data, isLoading, isError, error, isFetching } = useStudies({
    queue,
    risk: queue === 'main' && doctor ? risk : undefined,
    search: debounced,
    hideReviewed,
    page,
    pageSize: PAGE_SIZE,
  });

  const tabStyle = (on: boolean): React.CSSProperties => ({
    font: 'inherit',
    fontSize: 15,
    cursor: 'pointer',
    background: 'transparent',
    border: 0,
    padding: '8px 2px',
    marginRight: 18,
    color: on ? 'var(--ms-text)' : 'var(--ms-muted)',
    fontWeight: on ? 700 : 400,
    borderBottom: `2px solid ${on ? 'var(--ms-accent)' : 'transparent'}`,
  });
  const counts =
    data?.counts ??
    (summary ? { main: summary.main, unreliable: summary.unreliable, byRisk: summary.byRisk } : undefined);
  const chips: { id: Risk | undefined; label: string; n?: number }[] = [
    { id: undefined, label: t('chips.all'), n: counts?.main },
    { id: 'high', label: t('common:risk.high'), n: counts?.byRisk?.high },
    { id: 'mid', label: t('common:risk.mid'), n: counts?.byRisk?.mid },
    { id: 'low', label: t('common:risk.low'), n: counts?.byRisk?.low },
  ];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 20px' }}>
        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{t('title')}</h1>
          <span style={{ color: 'var(--ms-muted)' }}>
            {t('subtitle')}
            {live !== 'live' && t('connecting')}
            {isFetching && !isLoading && t('updating')}
          </span>
        </div>
        <TextInput
          aria-label={t('search.aria')}
          placeholder={t('search.placeholder')}
          title={t('search.title')}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
          w={380}
          maw="100%"
          size="md"
          styles={{ input: { textOverflow: 'ellipsis' } }}
          leftSection={
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-4-4" />
            </svg>
          }
        />
        {hasRole('doctor', 'technician') && (
          <Button size="md" component={Link} to="/upload">
            {t('uploadManual')}
          </Button>
        )}
      </header>

      <section aria-label={t('summary.region')} className="ms-kpi-grid">
        <SummaryCards summary={summary} doctor={doctor} />
      </section>

      <div
        role="tablist"
        style={{ display: 'flex', alignItems: 'center', borderBottom: '1px solid var(--ms-border)' }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={queue === 'main'}
          style={tabStyle(queue === 'main')}
          onClick={() => {
            setQueue('main');
            setPage(1);
          }}
        >
          {t('tabs.main')}
          {counts ? ` · ${counts.main}` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={queue === 'unreliable'}
          style={tabStyle(queue === 'unreliable')}
          onClick={() => {
            setQueue('unreliable');
            setPage(1);
          }}
        >
          {t('tabs.unreliable')}
          {counts ? ` · ${counts.unreliable}` : ''}
        </button>
      </div>

      {queue === 'main' ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {(doctor ? chips : []).map((c) => {
            const on = c.id === risk;
            return (
              <button
                key={c.label}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setRisk(c.id);
                  setPage(1);
                }}
                style={{
                  font: 'inherit',
                  fontSize: 13,
                  cursor: 'pointer',
                  height: 34,
                  padding: '0 14px',
                  borderRadius: 17,
                  background: on ? 'var(--ms-text)' : 'var(--ms-surface)',
                  color: on ? 'var(--ms-bg)' : 'var(--ms-text-soft)',
                  border: `1px solid ${on ? 'var(--ms-text)' : 'var(--ms-border-strong)'}`,
                  fontWeight: on ? 600 : 400,
                }}
              >
                {c.label}
                {c.n !== undefined ? ` · ${c.n}` : ''}
              </button>
            );
          })}
          <div style={{ flex: 1 }} />
          <Checkbox
            label={t('hideReviewed')}
            checked={hideReviewed}
            onChange={(e) => {
              const v = e.currentTarget.checked;
              setHideReviewed(v);
              writeHide(v);
              setPage(1);
            }}
          />
        </div>
      ) : (
        <div
          style={{
            background: 'var(--ms-unrel-bg)',
            border: '1px solid var(--ms-unrel-bd)',
            borderRadius: 10,
            padding: '12px 14px',
            color: 'var(--ms-unrel-fg)',
            fontSize: 13,
          }}
        >
          {t('unreliableNote')}
        </div>
      )}

      {isError && (
        <Alert color="red" title={t('loadError')}>
          {errorText(error)}
        </Alert>
      )}

      <div className="ms-card" style={{ overflowX: 'auto' }}>
        <table className="ms-table">
          <thead>
            {doctor ? (
              <tr>
                <th>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {t('col.risk')}
                    <ScoreHint />
                  </span>
                </th>
                <th>{t('col.patient')}</th>
                <th>{t('col.received')}</th>
                <th className="ms-col-source">{t('col.source')}</th>
                <th className="ms-col-findings">{t('col.findings')}</th>
                <th>{t('col.status')}</th>
                <th className="ms-col-open" aria-label={t('col.actions')} />
              </tr>
            ) : (
              <tr>
                <th>{t('col.patient')}</th>
                <th>{t('col.received')}</th>
                <th>{t('col.source')}</th>
                <th>{t('col.view')}</th>
                <th>{t('col.status')}</th>
              </tr>
            )}
          </thead>
          <tbody>
            {data?.items.map((s) => (
              <Row key={s.id} s={s} onOpen={doctor ? () => navigate(`/studies/${s.id}`) : undefined} />
            ))}
          </tbody>
        </table>
        {isLoading && (
          <div
            style={{ padding: '8px 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}
            aria-busy="true"
            aria-label={t('loading')}
          >
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} height={44} radius={6} />
            ))}
          </div>
        )}
        {data && data.items.length === 0 && (
          <div style={{ padding: 24, color: 'var(--ms-muted)', textAlign: 'center' }}>
            {debounced ? t('emptySearch') : t('empty')}
          </div>
        )}
      </div>

      {pages > 1 && <Pagination total={pages} value={page} onChange={setPage} />}

      <Disclaimer extra={doctor ? t('footerDoctor') : t('footerTech')} />
    </>
  );
}
