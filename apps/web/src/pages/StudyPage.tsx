import { Alert, Button, Popover, Skeleton, Slider, Tooltip } from '@mantine/core';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

import { errorText, heatmapUrl, imageUrl, openInOhif, useModelDown, useStudy } from '../api/client';
import type { Prediction, StudyDetail } from '../api/types';
import { Disclaimer } from '../components/Disclaimer';
import { Conclusion, ReviewActions } from '../components/study/Conclusion';
import { useReview } from '../components/study/useReview';
import { DemoTruthPanel } from '../components/study/DemoTruthPanel';
import { ConditionsList } from '../components/study/ConditionsList';
import { DynamicsCard } from '../components/study/DynamicsCard';
import { TriageCard } from '../components/study/TriageCard';
import { clampZoom, DEFAULT_VIEW, Viewer, type ViewState } from '../components/viewer/Viewer';
import {
  className,
  dateTimeLabel,
  num,
  patientLabel,
  sourceLabel,
  timeLabel,
  viewLabel,
} from '../lib/format';
import { mainFindingClass } from '../lib/heatmap';

export const OPACITIES = [0, 0.3, 0.6, 0.9] as const;

export function defaultClass(s: StudyDetail): number | null {
  return mainFindingClass(s.analysis?.predictions ?? []);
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

function ToolIcon({ d, circle }: { d: string; circle?: boolean }) {
  return (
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
      {circle && <circle cx="11" cy="11" r="7" />}
      <path d={d} />
    </svg>
  );
}

function Header({ s }: { s: StudyDetail }) {
  const { t } = useTranslation('study');
  const prev = s.previous;
  const modelDetails = s.analysis
    ? t('header.modelDetails', {
        model: s.analysis.modelVersion,
        method: s.analysis.thresholdMethod,
        sec: num(s.analysis.processingMs / 1000, 1),
      })
    : null;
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
        {t('header.back')}
      </Link>
      <span style={{ width: 1, height: 22, background: 'var(--ms-border-strong)' }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 320px', minWidth: 0 }}>
        <h1 style={{ margin: 0, fontWeight: 700, fontSize: 16 }}>
          {t('header.title', {
            patient: patientLabel(s.patientCode),
            number: s.numberLabel,
            view: viewLabel(s),
            date: dateTimeLabel(s.studyDate ?? s.receivedAt),
          })}
        </h1>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }} data-testid="study-meta">
          {sourceLabel(s.source)}
          {' · '}
          {prev
            ? t('header.previous', {
                when: timeLabel(prev.studyDate ?? prev.receivedAt),
                number: prev.numberLabel,
              })
            : t('header.firstImage')}
          {modelDetails && (
            <>
              {' · '}
              <Tooltip label={modelDetails} withArrow multiline w={320}>
                <span style={{ cursor: 'help', textDecoration: 'underline dotted' }} tabIndex={0}>
                  {t('header.model')}
                  <span className="ms-visually-hidden">: {modelDetails}</span>
                </span>
              </Tooltip>
            </>
          )}
        </span>
      </div>
    </header>
  );
}

const two = (n: number) => String(n).padStart(2, '0');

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
  const { t } = useTranslation('study');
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
        <b>{t('common:status.locked', { login })}</b>{' '}
        {t('lock.text', { time: `${two(d.getHours())}:${two(d.getMinutes())}` })}
      </span>
      <Button size="xs" variant="outline" color="yellow" loading={busy} onClick={onTakeOver}>
        {t('lock.takeOver')}
      </Button>
    </div>
  );
}

function NewImagesBanner({ count, at }: { count: number; at: string }) {
  const { t } = useTranslation('study');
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
      <b>{t('newImages.title')}</b>{' '}
      {t('newImages.text', { count, time: `${two(d.getHours())}:${two(d.getMinutes())}` })}
    </div>
  );
}

function HistoryNote({ s }: { s: StudyDetail }) {
  const { t } = useTranslation('study');
  const view = (v: string | null) => (v ? viewLabel({ viewCode: v }) : t('history.unknownView'));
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
        <span>{t('history.betterView', { from: view(prev.viewPosition), to: view(cur.viewPosition) })}</span>
      )}
      {exp && (
        <span>
          {t('history.pacs', { version: exp.version, kind: t(`history.exportKind.${exp.kind}`) })}
          {exp.error
            ? t('history.pacsError', { error: exp.error })
            : exp.stored
              ? ''
              : t('history.pacsSending')}
        </span>
      )}
    </div>
  );
}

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
  const { t } = useTranslation('study');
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
        <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{t(`readOnly.${r.readOnlyReason}`)}</span>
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
          noFindingRule={t('common:rules.noFindingCap')}
          selected={cls}
          onSelect={onSelect}
          review={{ verdicts: api.verdicts, editable, onVerdict: api.setVerdict, onComment: api.setComment }}
        />
      )}
      {s.demoTruth && <DemoTruthPanel t={s.demoTruth} />}
      <Conclusion s={s} api={api} />
      <Disclaimer />
      <ReviewActions s={s} api={api} heatmap={heatmap} />
    </>
  );
}

export function StudyPage() {
  const { t } = useTranslation('study');
  const { id } = useParams();
  const { data: s, isLoading, isError, error } = useStudy(id);
  const [view, setView] = useState<ViewState>(DEFAULT_VIEW);
  const [selected, setSelected] = useState<number | null | undefined>(undefined);
  const [opacity, setOpacity] = useState<number>(0.6);
  const [compare, setCompare] = useState(false);
  const onView = useCallback((v: ViewState) => setView(v), []);
  const modelDown = useModelDown();

  const cls = selected === undefined && s ? defaultClass(s) : (selected ?? null);
  const selectedPred = useMemo(() => s?.analysis?.predictions.find((p) => p.id === cls), [s, cls]);

  if (isLoading) {
    return (
      <div style={{ display: 'flex', height: '100vh' }} aria-busy="true" aria-label={t('loading')}>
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
        <Link to="/">← {t('header.back')}</Link>
        <Alert color="red" title={t('openError')}>
          {error ? errorText(error) : t('common:errors.code.STUDY_NOT_FOUND')}
        </Alert>
        <Disclaimer />
      </div>
    );
  }

  const hasMask = Boolean(s.analysis) && cls !== null && !modelDown;
  const canCompare = Boolean(s.previous);
  const showCompare = compare && canCompare;

  return (
    <div className="ms-study">
      <Header s={s} />
      <div className="ms-study-body">
        <section aria-label={t('viewer.region')} className="ms-study-viewer">
          <div
            role="toolbar"
            aria-label={t('viewer.tools')}
            style={{
              display: 'flex',
              flexWrap: 'nowrap',
              overflowX: 'auto',
              alignItems: 'center',
              gap: 6,
              padding: '10px 14px',
              borderBottom: '1px solid #1C232D',
            }}
          >
            <Tooltip label={t('viewer.zoomIn')} withArrow>
              <button
                type="button"
                aria-label={t('viewer.zoomIn')}
                style={toolBtn}
                onClick={() => setView({ ...view, zoom: clampZoom(view.zoom * 1.25) })}
              >
                <ToolIcon circle d="M20 20l-4-4M11 8v6M8 11h6" />
              </button>
            </Tooltip>
            <Tooltip label={t('viewer.zoomOut')} withArrow>
              <button
                type="button"
                aria-label={t('viewer.zoomOut')}
                style={toolBtn}
                onClick={() => setView({ ...view, zoom: clampZoom(view.zoom / 1.25) })}
              >
                <ToolIcon circle d="M20 20l-4-4M8 11h6" />
              </button>
            </Tooltip>
            <Tooltip label={t('viewer.panHint')} withArrow multiline w={260}>
              <span
                style={{ ...toolBtn, cursor: 'help' }}
                role="img"
                aria-label={t('viewer.pan')}
                tabIndex={0}
              >
                <ToolIcon d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
              </span>
            </Tooltip>
            <Popover position="bottom-start" withArrow shadow="md">
              <Popover.Target>
                <button
                  type="button"
                  aria-label={t('viewer.windowing')}
                  title={t('viewer.windowing')}
                  style={view.brightness !== 1 || view.contrast !== 1 ? toolOn : toolBtn}
                >
                  <ToolIcon d="M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18" />
                </button>
              </Popover.Target>
              <Popover.Dropdown>
                <div style={{ width: 240, display: 'flex', flexDirection: 'column', gap: 14, padding: 4 }}>
                  <label style={{ fontSize: 13 }}>
                    {t('viewer.brightness', { pct: Math.round(view.brightness * 100) })}
                    <Slider
                      min={0.3}
                      max={2.5}
                      step={0.05}
                      value={view.brightness}
                      label={null}
                      onChange={(v) => setView({ ...view, brightness: v })}
                      aria-label={t('viewer.brightnessAria')}
                    />
                  </label>
                  <label style={{ fontSize: 13 }}>
                    {t('viewer.contrast', { pct: Math.round(view.contrast * 100) })}
                    <Slider
                      min={0.3}
                      max={3}
                      step={0.05}
                      value={view.contrast}
                      label={null}
                      onChange={(v) => setView({ ...view, contrast: v })}
                      aria-label={t('viewer.contrastAria')}
                    />
                  </label>
                </div>
              </Popover.Dropdown>
            </Popover>
            <Tooltip label={t('viewer.invert')} withArrow>
              <button
                type="button"
                aria-label={t('viewer.invert')}
                aria-pressed={view.invert}
                style={view.invert ? toolOn : toolBtn}
                onClick={() => setView({ ...view, invert: !view.invert })}
              >
                <ToolIcon d="M4 4h16v16H4zM4 20L20 4" />
              </button>
            </Tooltip>
            <Tooltip label={t('viewer.reset')} withArrow>
              <button
                type="button"
                aria-label={t('viewer.reset')}
                style={toolBtn}
                onClick={() => setView(DEFAULT_VIEW)}
              >
                <ToolIcon d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4" />
              </button>
            </Tooltip>
            {canCompare ? (
              <Tooltip
                label={t('viewer.compareHint', {
                  when: timeLabel(s.previous!.studyDate ?? s.previous!.receivedAt),
                  number: s.previous!.numberLabel,
                })}
                withArrow
              >
                <button
                  type="button"
                  aria-pressed={showCompare}
                  style={{ ...(showCompare ? toolOn : toolBtn), whiteSpace: 'nowrap' }}
                  onClick={() => setCompare(!compare)}
                >
                  {showCompare ? t('viewer.compareClose') : t('viewer.compare')}
                </button>
              </Tooltip>
            ) : (
              <Tooltip label={t('dynamics.noPrevious')}>
                <span
                  style={{
                    ...toolBtn,
                    color: 'var(--ms-faint)',
                    cursor: 'not-allowed',
                    whiteSpace: 'nowrap',
                  }}
                  aria-disabled="true"
                >
                  {t('viewer.compare')}
                </span>
              </Tooltip>
            )}
            <div style={{ flex: 1 }} />
            <Button
              variant="outline"
              className="ms-btn-outline"
              onClick={() => void openInOhif(s.id)}
              style={{ flexShrink: 0 }}
            >
              {t('viewer.ohif')}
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
            <span style={{ color: 'var(--ms-muted)' }}>{t('heatmap.label')}</span>
            {modelDown ? (
              <span style={{ fontWeight: 600, color: 'var(--ms-high-fg)' }} data-testid="heatmap-unavailable">
                {t('heatmap.modelDown')}
              </span>
            ) : (
              <span style={{ fontWeight: 600, color: 'var(--ms-mid-fg)' }}>
                {selectedPred
                  ? className(selectedPred.name_en)
                  : !s.analysis
                    ? t('heatmap.afterAnalysis')
                    : defaultClass(s) === null
                      ? t('heatmap.noneShown')
                      : t('heatmap.choose')}
              </span>
            )}
            {!modelDown && (
              <>
                <span className="ms-heatmap-hint" style={{ color: 'var(--ms-faint)' }}>
                  {t('heatmap.hint')}
                </span>
                <div style={{ flex: 1 }} />
                <span style={{ color: 'var(--ms-muted)' }}>{t('heatmap.opacity')}</span>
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
                    {o === 0 ? t('heatmap.off') : `${Math.round(o * 100)}%`}
                  </button>
                ))}
              </>
            )}
          </div>

          <div style={{ flex: 1, display: 'flex', gap: 16, padding: 16, minHeight: 0 }}>
            {showCompare && s.previous && (
              <Viewer
                src={imageUrl(s.previous.id)}
                alt={t('viewer.previousAlt', { number: s.previous.numberLabel })}
                view={view}
                onView={onView}
                caption={t('viewer.previousCaption', {
                  when: timeLabel(s.previous.studyDate ?? s.previous.receivedAt),
                  number: s.previous.numberLabel,
                })}
              />
            )}
            <Viewer
              src={imageUrl(s.id)}
              alt={
                selectedPred
                  ? t('viewer.altHeatmap', { number: s.numberLabel, name: className(selectedPred.name_en) })
                  : t('viewer.alt', { number: s.numberLabel })
              }
              maskSrc={hasMask ? heatmapUrl(s.id, cls!) : null}
              maskOpacity={opacity}
              view={view}
              onView={onView}
              caption={
                showCompare
                  ? t('viewer.currentCaption', {
                      when: timeLabel(s.studyDate ?? s.receivedAt),
                      number: s.numberLabel,
                    })
                  : undefined
              }
              captionStrong
            />
          </div>
        </section>

        <aside aria-label={t('results')} className="ms-study-panel">
          <ResultsPanel s={s} cls={cls} onSelect={(i) => setSelected(i)} heatmap={selectedPred ?? null} />
        </aside>
      </div>
    </div>
  );
}
