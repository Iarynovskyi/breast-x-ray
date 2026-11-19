import { Alert, Button, Popover, Skeleton, Slider, Tooltip } from '@mantine/core';
import { useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';

import { heatmapUrl, imageUrl, openInOhif, useStudy } from '../api/client';
import type { Prediction, StudyDetail } from '../api/types';
import { Disclaimer } from '../components/Disclaimer';
import { Conclusion } from '../components/study/Conclusion';
import { useReview } from '../components/study/useReview';
import { DemoTruthPanel } from '../components/study/DemoTruthPanel';
import { ConditionsList } from '../components/study/ConditionsList';
import { DynamicsCard } from '../components/study/DynamicsCard';
import { TriageCard } from '../components/study/TriageCard';
import { clampZoom, DEFAULT_VIEW, Viewer, type ViewState } from '../components/viewer/Viewer';
import { dateTimeLabel, timeLabel, viewLabel } from '../lib/format';

/** Прозорість маски: «Вимк.» і 30 / 60 / 90 % непрозорості накладання. */
export const OPACITIES = [0, 0.3, 0.6, 0.9] as const;

const NOT_HEATMAP_DEFAULT = new Set(['No Finding', 'Support Devices']);

/** Стан для теплової карти за замовчуванням: найімовірніша патологія. */
export function defaultClass(s: StudyDetail): number | null {
  const preds = s.analysis?.predictions ?? [];
  const best = [...preds]
    .filter((p) => !NOT_HEATMAP_DEFAULT.has(p.name_en))
    .sort((a, b) => b.probability - a.probability)[0];
  return best?.id ?? null;
}

const toolBtn: React.CSSProperties = {
  height: 36,
  minWidth: 36,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--ms-border-strong)',
  background: 'var(--ms-surface)',
  color: 'var(--ms-text)',
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 13,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
};
const toolOn: React.CSSProperties = {
  ...toolBtn,
  border: '1px solid var(--ms-accent)',
  background: 'var(--ms-surface-active)',
  fontWeight: 600,
};

function Header({ s }: { s: StudyDetail }) {
  const prev = s.previous;
  return (
    <header
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '10px 16px',
        padding: '14px 24px',
        background: 'var(--ms-sidebar)',
        borderBottom: '1px solid var(--ms-border)',
      }}
    >
      <Link
        to="/"
        style={{ display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none', fontWeight: 600 }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M15 6l-6 6 6 6" />
        </svg>
        Робочий список
      </Link>
      <span style={{ width: 1, height: 22, background: 'var(--ms-border-strong)' }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 320px' }}>
        <h1 style={{ margin: 0, fontWeight: 700, fontSize: 16 }}>
          Пацієнт {s.patientCode} · дослідження {s.numberLabel} · {viewLabel(s)}
        </h1>
        <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
          {dateTimeLabel(s.studyDate ?? s.receivedAt)} · {s.sourceLabel}
          {prev
            ? ` · попередній знімок: ${timeLabel(prev.studyDate ?? prev.receivedAt)} (${prev.numberLabel})`
            : ' · перший знімок пацієнта'}
          {s.analysis &&
            ` · модель ${s.analysis.modelVersion}, ${(s.analysis.processingMs / 1000).toFixed(1)} с`}
        </span>
      </div>
    </header>
  );
}

const two = (n: number) => String(n).padStart(2, '0');

/** «В роботі» в іншого лікаря: лише перегляд і кнопка «Взяти на себе» (дія в журналі). */
function LockBanner({
  login,
  until,
  onTakeOver,
  busy,
}: {
  login: string;
  until: string;
  onTakeOver: () => void;
  busy: boolean;
}) {
  const d = new Date(until);
  return (
    <div
      role="status"
      data-testid="lock-banner"
      style={{
        background: 'var(--ms-mid-bg)',
        border: '1px solid var(--ms-mid-bd)',
        color: 'var(--ms-mid-fg)',
        borderRadius: 10,
        padding: '10px 14px',
        fontSize: 13,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '8px 12px',
      }}
    >
      <span style={{ flex: '1 1 220px' }}>
        <b>В роботі · {login}</b> (до {two(d.getHours())}:{two(d.getMinutes())}). Ви бачите картку лише для
        перегляду.
      </span>
      <Button size="xs" variant="outline" color="yellow" loading={busy} onClick={onTakeOver}>
        Взяти на себе
      </Button>
    </div>
  );
}

/**
 * Після підтвердження в дослідження надійшли нові знімки: статус не змінюється автоматично, лікар вирішує сам
 * (скасувати підтвердження — тоді краща проєкція піде на повторний аналіз).
 */
function NewImagesBanner({ count, at }: { count: number; at: string }) {
  const d = new Date(at);
  return (
    <div
      role="status"
      data-testid="new-images-banner"
      style={{
        background: 'var(--ms-unrel-bg)',
        border: '1px solid var(--ms-unrel-bd)',
        color: 'var(--ms-unrel-fg)',
        borderRadius: 10,
        padding: '10px 14px',
        fontSize: 13,
        lineHeight: 1.5,
      }}
    >
      <b>Після підтвердження надійшли нові знімки</b> ({count}, останній о {two(d.getHours())}:
      {two(d.getMinutes())}). Статус не змінено. Щоб урахувати їх, скасуйте підтвердження: якщо серед них
      краща проєкція, дослідження буде проаналізовано повторно.
    </div>
  );
}

const VIEW_SHORT: Record<string, string> = { PA: 'PA', AP: 'AP', LL: 'бічна', LATERAL: 'бічна' };

/** Повторний аналіз і результати в PACS — один рядок довідки. */
function HistoryNote({ s }: { s: StudyDetail }) {
  const h = s.analysisHistory ?? [];
  const cur = h.find((x) => x.current);
  const prev = h.filter((x) => !x.current).at(-1);
  const exp = (s.pacsExports ?? []).at(-1);
  if (!(cur && prev && cur.reason === 'better_view') && !exp) return null;
  return (
    <div
      data-testid="history-note"
      style={{ color: 'var(--ms-muted)', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      {cur && prev && cur.reason === 'better_view' && (
        <span>
          Повторний аналіз: надійшла краща проєкція ({VIEW_SHORT[prev.viewPosition ?? ''] ?? 'невідома'} →{' '}
          {VIEW_SHORT[cur.viewPosition ?? ''] ?? 'невідома'}). Попередній результат збережено в історії.
        </span>
      )}
      {exp && (
        <span>
          У PACS: версія {exp.version} — {exp.kindLabel.toLowerCase()}
          {exp.error ? ` (помилка: ${exp.error})` : exp.stored ? '' : ' (надсилається…)'}
        </span>
      )}
    </div>
  );
}

/** Права панель: сортування, динаміка, стани з оцінками лікаря, висновок і дії. */
function ResultsPanel({
  s,
  cls,
  onSelect,
  heatmap,
}: {
  s: StudyDetail;
  cls: number | null;
  onSelect: (id: number) => void;
  heatmap: Prediction | null;
}) {
  const api = useReview(s);
  const r = api.review;
  const editable = Boolean(r?.editable);
  return (
    <>
      {r?.lock && !r.lock.mine && (
        <LockBanner
          login={r.lock.login}
          until={r.lock.until}
          busy={api.busy}
          onTakeOver={() => void api.takeOver()}
        />
      )}
      {r && !r.editable && !r.confirmed && !(r.lock && !r.lock.mine) && r.readOnlyReason && (
        <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{r.readOnlyReason}</span>
      )}
      {s.newImagesAfterReview && (
        <NewImagesBanner count={s.newImagesAfterReview.count} at={s.newImagesAfterReview.at} />
      )}
      <TriageCard s={s} />
      <HistoryNote s={s} />
      <DynamicsCard s={s} />
      {s.analysis && (
        <ConditionsList
          predictions={s.analysis.predictions}
          lowAccuracyHint={s.analysis.lowAccuracyHint}
          noFindingRule={s.analysis.noFindingRule}
          selected={cls}
          onSelect={onSelect}
          review={{ verdicts: api.verdicts, editable, onVerdict: api.setVerdict, onComment: api.setComment }}
        />
      )}
      {s.demoTruth && <DemoTruthPanel t={s.demoTruth} />}
      <Conclusion s={s} api={api} heatmap={heatmap} />
      <Disclaimer />
    </>
  );
}

export function StudyPage() {
  const { id } = useParams();
  const { data: s, isLoading, isError, error } = useStudy(id);
  const [view, setView] = useState<ViewState>(DEFAULT_VIEW);
  const [selected, setSelected] = useState<number | null | undefined>(undefined);
  const [opacity, setOpacity] = useState<number>(0.6);
  const [compare, setCompare] = useState(false);
  const onView = useCallback((v: ViewState) => setView(v), []);

  const cls = selected === undefined && s ? defaultClass(s) : (selected ?? null);
  const selectedPred = useMemo(() => s?.analysis?.predictions.find((p) => p.id === cls), [s, cls]);

  if (isLoading) {
    return (
      <div
        style={{ display: 'flex', height: '100vh' }}
        aria-busy="true"
        aria-label="Завантаження дослідження"
      >
        <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton height={36} width="50%" />
          <Skeleton height={36} />
          <Skeleton style={{ flex: 1 }} />
        </div>
        <div
          style={{
            flex: '0 0 440px',
            padding: '18px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            borderLeft: '1px solid var(--ms-border)',
          }}
        >
          <Skeleton height={90} />
          <Skeleton height={60} />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={52} />
          ))}
        </div>
      </div>
    );
  }
  if (isError || !s) {
    return (
      <div style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Link to="/">← Робочий список</Link>
        <Alert color="red" title="Дослідження не відкривається">
          {(error as Error | null)?.message ?? 'Не знайдено'}
        </Alert>
        <Disclaimer />
      </div>
    );
  }

  const hasMask = Boolean(s.analysis) && cls !== null;
  const canCompare = Boolean(s.previous);
  const showCompare = compare && canCompare;

  return (
    // висота — рівно екран: знімок завжди видно цілком, а права панель прокручується окремо
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <Header s={s} />
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <section
          aria-label="Переглядач знімка"
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--ms-viewer-bg)',
          }}
        >
          <div
            role="toolbar"
            aria-label="Інструменти переглядача"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 6,
              padding: '10px 14px',
              borderBottom: '1px solid #1C232D',
            }}
          >
            <button
              type="button"
              aria-label="Збільшити"
              style={toolBtn}
              onClick={() => setView({ ...view, zoom: clampZoom(view.zoom * 1.25) })}
            >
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
                <path d="M20 20l-4-4M11 8v6M8 11h6" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Зменшити"
              style={toolBtn}
              onClick={() => setView({ ...view, zoom: clampZoom(view.zoom / 1.25) })}
            >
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
                <path d="M20 20l-4-4M8 11h6" />
              </svg>
            </button>
            <Tooltip label="Перетягуйте знімок мишею; колесо — масштаб; подвійний клік — вписати">
              <span style={{ ...toolBtn, cursor: 'help' }} aria-label="Переміщення: перетягуйте знімок">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
                </svg>
              </span>
            </Tooltip>
            <Popover position="bottom-start" withArrow shadow="md">
              <Popover.Target>
                <button type="button" style={view.brightness !== 1 || view.contrast !== 1 ? toolOn : toolBtn}>
                  Яскравість / контраст
                </button>
              </Popover.Target>
              <Popover.Dropdown>
                <div style={{ width: 240, display: 'flex', flexDirection: 'column', gap: 14, padding: 4 }}>
                  <label style={{ fontSize: 13 }}>
                    Яскравість {Math.round(view.brightness * 100)}%
                    <Slider
                      min={0.3}
                      max={2.5}
                      step={0.05}
                      value={view.brightness}
                      label={null}
                      onChange={(v) => setView({ ...view, brightness: v })}
                      aria-label="Яскравість"
                    />
                  </label>
                  <label style={{ fontSize: 13 }}>
                    Контраст {Math.round(view.contrast * 100)}%
                    <Slider
                      min={0.3}
                      max={3}
                      step={0.05}
                      value={view.contrast}
                      label={null}
                      onChange={(v) => setView({ ...view, contrast: v })}
                      aria-label="Контраст"
                    />
                  </label>
                </div>
              </Popover.Dropdown>
            </Popover>
            <button
              type="button"
              aria-pressed={view.invert}
              style={view.invert ? toolOn : toolBtn}
              onClick={() => setView({ ...view, invert: !view.invert })}
            >
              Інвертувати
            </button>
            {canCompare ? (
              <button
                type="button"
                aria-pressed={showCompare}
                style={showCompare ? toolOn : toolBtn}
                onClick={() => setCompare(!compare)}
              >
                {showCompare
                  ? 'Закрити порівняння'
                  : `Порівняти з попереднім (${timeLabel(s.previous!.studyDate ?? s.previous!.receivedAt)})`}
              </button>
            ) : (
              <Tooltip label="Попередніх знімків цього пацієнта немає">
                <span style={{ ...toolBtn, color: 'var(--ms-faint)', cursor: 'not-allowed' }}>
                  Порівняти з попереднім
                </span>
              </Tooltip>
            )}
            <button type="button" style={toolBtn} onClick={() => setView(DEFAULT_VIEW)}>
              Скинути
            </button>
            <div style={{ flex: 1 }} />
            <Button variant="outline" onClick={() => void openInOhif(s.id)}>
              Відкрити в OHIF
            </Button>
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '10px 16px',
              padding: '10px 14px',
              borderBottom: '1px solid #1C232D',
              fontSize: 13,
            }}
          >
            <span style={{ color: 'var(--ms-muted)' }}>Теплова карта:</span>
            <span style={{ fontWeight: 600, color: 'var(--ms-mid-fg)' }}>
              {selectedPred ? selectedPred.name_uk : s.analysis ? 'оберіть стан' : 'після аналізу'}
            </span>
            <span style={{ color: 'var(--ms-faint)' }}>(клік на стан праворуч)</span>
            <div style={{ flex: 1 }} />
            <span style={{ color: 'var(--ms-muted)' }}>Накладання</span>
            {OPACITIES.map((o) => (
              <button
                key={o}
                type="button"
                aria-pressed={opacity === o}
                onClick={() => setOpacity(o)}
                style={{
                  height: 30,
                  padding: '0 10px',
                  borderRadius: 6,
                  font: 'inherit',
                  fontSize: 12,
                  cursor: 'pointer',
                  background: opacity === o ? 'var(--ms-text)' : 'var(--ms-surface)',
                  color: opacity === o ? 'var(--ms-bg)' : 'var(--ms-text-soft)',
                  border: `1px solid ${opacity === o ? 'var(--ms-text)' : 'var(--ms-border-strong)'}`,
                }}
              >
                {o === 0 ? 'Вимк.' : `${Math.round(o * 100)}%`}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, display: 'flex', gap: 16, padding: 16, minHeight: 0 }}>
            {showCompare && s.previous && (
              <Viewer
                src={imageUrl(s.previous.id)}
                alt={`Попередній знімок ${s.previous.numberLabel}`}
                view={view}
                onView={onView}
                caption={`Попередній · ${timeLabel(s.previous.studyDate ?? s.previous.receivedAt)} · ${s.previous.numberLabel}`}
              />
            )}
            <Viewer
              src={imageUrl(s.id)}
              alt={`Знімок ${s.numberLabel}${selectedPred ? `, теплова карта: ${selectedPred.name_uk}` : ''}`}
              maskSrc={hasMask ? heatmapUrl(s.id, cls!) : null}
              maskOpacity={opacity}
              view={view}
              onView={onView}
              caption={
                showCompare
                  ? `Поточний · ${timeLabel(s.studyDate ?? s.receivedAt)} · ${s.numberLabel}`
                  : undefined
              }
              captionStrong
            />
          </div>
        </section>

        <aside
          aria-label="Результати"
          style={{
            flex: '0 0 440px',
            boxSizing: 'border-box',
            background: 'var(--ms-sidebar)',
            borderLeft: '1px solid var(--ms-border)',
            padding: '18px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            overflowY: 'auto',
          }}
        >
          <ResultsPanel s={s} cls={cls} onSelect={(i) => setSelected(i)} heatmap={selectedPred ?? null} />
        </aside>
      </div>
    </div>
  );
}
