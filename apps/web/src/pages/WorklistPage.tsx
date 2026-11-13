import { Alert, Button, Checkbox, Pagination, Skeleton, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { useStudies, useSummary } from '../api/client';
import type { LiveState } from '../api/events';
import type { Risk, StudiesSummary, StudyListItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { RiskBadge, ScoreLabel, StatusBadge } from '../components/badges';
import { Disclaimer } from '../components/Disclaimer';
import { agoLabel, LEVEL_UK, timeLabel, viewLabel } from '../lib/format';

type Queue = 'main' | 'unreliable';
const PAGE_SIZE = 50;

/** «7 хв», «1 год 05 хв»; немає даних — «—». */
export function minutesLabel(min: number | null | undefined): string {
  if (min === null || min === undefined) return '—';
  const m = Math.round(min);
  if (m < 60) return `${m} хв`;
  return `${Math.floor(m / 60)} год ${String(m % 60).padStart(2, '0')} хв`;
}

/** «Сховати переглянуті» — зручність одного робочого місця: запам’ятовується в браузері (без даних пацієнтів). */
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
  } catch {
    /* сховище недоступне — лише на цю сесію */
  }
}

function SummaryCards({ summary, doctor }: { summary: StudiesSummary | undefined; doctor: boolean }) {
  if (!doctor) {
    return (
      <>
        <SummaryCard label="Надійшло за 24 год" value={summary?.last24h ?? '—'} />
        <SummaryCard label="В обробці зараз" value={summary?.pending ?? '—'} />
        <SummaryCard label="Переглянуто лікарями за 24 год" value={summary?.reviewed24h ?? '—'} />
        <SummaryCard label="Ненадійні знімки" value={summary?.unreliable ?? '—'} />
      </>
    );
  }
  return (
    <>
      <SummaryCard label="Надійшло за 24 год" value={summary?.last24h ?? '—'} />
      <SummaryCard label="Першочергово, не переглянуто" value={summary?.byRisk?.high ?? '—'} tone="high" />
      <SummaryCard
        label="Медіана до перегляду (першочергові)"
        value={minutesLabel(summary?.medianToReviewHighMin)}
        hint={
          summary?.medianToReviewHighCount
            ? `від надходження до підтвердження · за 24 год · ${summary.medianToReviewHighCount} досл.`
            : 'за 24 год першочергових підтверджень ще немає'
        }
      />
      <SummaryCard label="Можна відкласти" value={summary?.byRisk?.low ?? '—'} />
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

/** «Пневмоторакс (ймовірно), плевральний випіт (можливо)». */
export function findingsText(s: StudyListItem): string {
  if (s.status === 'received' || s.status === 'analyzing') return 'Аналіз триває…';
  if (s.status === 'failed') return 'Аналіз не вдався — потрібен перегляд без моделі';
  if (s.status === 'unreliable') {
    const severe = s.warnings.filter((w) => w.severity === 'severe');
    const msgs = (severe.length ? severe : s.warnings).map((w) => w.message.replace(/[.\s]+$/, ''));
    return msgs.length ? `${msgs.join('; ')}: результату не показано` : 'Результату не показано';
  }
  if (!s.findings.length) {
    // «переглянути» без станів «можливо» / «ймовірно»: модель не підтверджує норму (бал вище порогу)
    return s.risk === 'mid' ? 'Явних знахідок немає, але норма не підтверджена' : 'Без значущих знахідок';
  }
  return s.findings
    .map(
      (f, i) =>
        `${i === 0 ? f.name_uk : f.name_uk.charAt(0).toLowerCase() + f.name_uk.slice(1)} (${LEVEL_UK[f.level]})`,
    )
    .join(', ');
}

function Row({ s, onOpen }: { s: StudyListItem; onOpen?: () => void }) {
  if (!onOpen) {
    // без ролі лікаря: лише статуси, без результатів моделі і без переходу в картку
    return (
      <tr aria-label={`${s.patientCode} ${s.numberLabel}`} style={{ cursor: 'default' }}>
        <td>
          <span style={{ fontWeight: 600 }}>
            {s.patientCode} · {s.numberLabel}
          </span>
        </td>
        <td style={{ color: 'var(--ms-text-soft)', whiteSpace: 'nowrap' }}>
          {timeLabel(s.receivedAt)}
          {agoLabel(s.receivedAt) && (
            <span style={{ color: 'var(--ms-muted)' }}> · {agoLabel(s.receivedAt)}</span>
          )}
        </td>
        <td style={{ color: 'var(--ms-text-soft)' }}>{s.sourceLabel}</td>
        <td style={{ color: 'var(--ms-text-soft)' }}>{viewLabel(s.viewPosition)}</td>
        <td>
          <StatusBadge status={s.status} label={s.statusLabel} locked={Boolean(s.lock)} />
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
      aria-label={`${s.patientCode} ${s.numberLabel}`}
      style={s.reviewed ? { opacity: 0.72 } : undefined}
    >
      <td>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <RiskBadge risk={s.risk} status={s.status} />
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            {s.triage && s.status !== 'unreliable' ? (
              <ScoreLabel score={s.triage.score} />
            ) : s.status === 'unreliable' ? (
              'не оцінено'
            ) : (
              '—'
            )}
          </span>
        </div>
      </td>
      <td>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 600 }}>
            {s.patientCode} · {s.numberLabel}
          </span>
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            {viewLabel(s.viewPosition)} · {s.hasPrevious ? 'є попередній' : 'перший знімок'}
          </span>
        </div>
      </td>
      <td style={{ color: 'var(--ms-text-soft)', whiteSpace: 'nowrap' }}>
        {timeLabel(s.receivedAt)}
        {agoLabel(s.receivedAt) && (
          <span style={{ color: 'var(--ms-muted)' }}> · {agoLabel(s.receivedAt)}</span>
        )}
      </td>
      <td style={{ color: 'var(--ms-text-soft)' }}>{s.sourceLabel}</td>
      <td style={{ maxWidth: 420 }}>{findingsText(s)}</td>
      <td>
        <StatusBadge status={s.status} label={s.statusLabel} locked={Boolean(s.lock)} />
        {s.reviewed && s.reviewedBy && (
          <div style={{ color: 'var(--ms-muted)', fontSize: 12, marginTop: 3 }}>{s.reviewedBy}</div>
        )}
      </td>
      <td style={{ textAlign: 'right' }}>
        <a
          href={`/studies/${s.id}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpen();
          }}
          style={{ fontWeight: 600, textDecoration: 'none' }}
        >
          Відкрити
        </a>
      </td>
    </tr>
  );
}

export function WorklistPage({ live }: { live: LiveState }) {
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
  // лічильники вкладок і фільтрів — з урахуванням пошуку (відповідь списку); поки її немає — загальні
  const counts =
    data?.counts ??
    (summary ? { main: summary.main, unreliable: summary.unreliable, byRisk: summary.byRisk } : undefined);
  const chips: { id: Risk | undefined; label: string; n?: number }[] = [
    { id: undefined, label: 'Усі', n: counts?.main },
    { id: 'high', label: 'Першочергово', n: counts?.byRisk?.high },
    { id: 'mid', label: 'Переглянути', n: counts?.byRisk?.mid },
    { id: 'low', label: 'Можна відкласти', n: counts?.byRisk?.low },
  ];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 20px' }}>
        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>Робочий список</h1>
          <span style={{ color: 'var(--ms-muted)' }}>
            Нові знімки з’являються автоматично
            {live !== 'live' && ' · підключення до оновлень…'}
            {isFetching && !isLoading && ' · оновлення…'}
          </span>
        </div>
        <TextInput
          aria-label="Пошук за номером дослідження або кодом пацієнта"
          placeholder="№ дослідження або код пацієнта (П-0187)"
          title="№0043, 43, П-0187, p187 — з нулями чи без; часткові збіги"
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
            + Завантажити вручну
          </Button>
        )}
      </header>

      <section
        aria-label="Підсумок"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}
      >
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
          Основна черга{counts ? ` · ${counts.main}` : ''}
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
          Ненадійні знімки{counts ? ` · ${counts.unreliable}` : ''}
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
            label="Сховати переглянуті"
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
          Ці знімки система не оцінювала: погана якість або це не рентгенограма грудної клітки. Потрібен
          повторний знімок або ручний перегляд.
        </div>
      )}

      {isError && (
        <Alert color="red" title="Не вдалося завантажити список">
          {(error as Error).message}
        </Alert>
      )}

      <div className="ms-card" style={{ overflowX: 'auto' }}>
        <table className="ms-table">
          <thead>
            {doctor ? (
              <tr>
                <th>Ризик</th>
                <th>Пацієнт · дослідження</th>
                <th>Надійшов</th>
                <th>Джерело</th>
                <th>Основні знахідки моделі</th>
                <th>Статус</th>
                <th aria-label="Дії" />
              </tr>
            ) : (
              <tr>
                <th>Пацієнт · дослідження</th>
                <th>Надійшов</th>
                <th>Джерело</th>
                <th>Проєкція</th>
                <th>Статус</th>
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
            aria-label="Завантаження списку"
          >
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} height={44} radius={6} />
            ))}
          </div>
        )}
        {data && data.items.length === 0 && (
          <div style={{ padding: 24, color: 'var(--ms-muted)', textAlign: 'center' }}>
            {debounced
              ? 'Нічого не знайдено'
              : 'Досліджень поки немає. Знімки з апарата з’являться тут автоматично.'}
          </div>
        )}
      </div>

      {pages > 1 && <Pagination total={pages} value={page} onChange={setPage} />}

      <Disclaimer
        extra={
          doctor
            ? 'Ризик = 1 − P(без патологій); «можна відкласти» — нижче порогу, підібраного на заданій чутливості.'
            : 'Результати моделі й висновки бачать лише лікарі.'
        }
      />
    </>
  );
}
