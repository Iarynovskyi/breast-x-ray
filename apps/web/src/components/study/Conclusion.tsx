import { Alert, Button, Group, Menu, Modal, Text, Textarea, Tooltip } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { errorText, reportPdfUrl, systemReportPdfUrl } from '../../api/client';
import type { Prediction, StudyDetail } from '../../api/types';
import type { ReviewApi, SaveState } from './useReview';
import { rejectedMentioned } from '../../lib/conclusion';
import { classNameLower } from '../../lib/format';
import { mainFindingClass } from '../../lib/heatmap';
import i18n from '../../i18n';

export function ModelText({ report }: { report: NonNullable<StudyDetail['reportEn']> }) {
  const { t } = useTranslation('study');
  const flagged = new Map(report.flaggedSentences.map((f) => [f.index, f]));
  if (!report.sentences.length) {
    return <span style={{ color: 'var(--ms-muted)' }}>{t('conclusion.noModelText')}</span>;
  }
  return (
    <p style={{ margin: 0 }} lang="en">
      {report.sentences.map((s, i) => {
        const f = flagged.get(i);
        return (
          <span key={i}>
            {f ? (
              <Tooltip
                label={t('conclusion.contradicts', { list: f.classes.map(classNameLower).join(', ') })}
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

const two = (n: number) => String(n).padStart(2, '0');
const hm = (iso: string | Date) => {
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

export function saveLabel(s: SaveState): string {
  const t = (k: string, o: Record<string, unknown> = {}) => i18n.t(`study:save.${k}`, o) as string;
  switch (s.kind) {
    case 'pending':
      return t('pending');
    case 'saving':
      return t('saving');
    case 'saved':
      return t('saved', { time: hm(s.at) });
    case 'error':
      return t('error', { message: s.message });
    default:
      return '';
  }
}

function UnconfirmButton({ api }: { api: ReviewApi }) {
  const { t } = useTranslation('study');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const until = api.review?.unconfirmUntil;
  return (
    <>
      <Button variant="subtle" size="xs" onClick={() => setOpen(true)}>
        {t('unconfirm.button')}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('unconfirm.button')} centered>
        <Text size="sm" mb="sm">
          {t('unconfirm.text')}
          {until && t('unconfirm.until', { time: hm(until) })}
        </Text>
        <Textarea
          label={t('unconfirm.reason')}
          placeholder={t('unconfirm.placeholder')}
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          error={error}
          data-autofocus
        />
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setOpen(false)}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            color="red"
            loading={api.busy}
            onClick={() => {
              if (reason.trim().length < 5) {
                setError(t('common:errors.code.REVIEW_REASON_TOO_SHORT'));
                return;
              }
              api
                .unconfirm(reason.trim())
                .then(() => {
                  setOpen(false);
                  setReason('');
                  setError(null);
                })
                .catch((e: unknown) => setError(errorText(e)));
            }}
          >
            {t('unconfirm.button')}
          </Button>
        </Group>
      </Modal>
    </>
  );
}

function PdfButton({
  s,
  confirmed,
  heatmap,
}: {
  s: StudyDetail;
  confirmed: boolean;
  heatmap: Prediction | null;
}) {
  const { t } = useTranslation('study');
  const system = !confirmed;
  const enabled = confirmed || Boolean(s.analysis);
  const button = (
    <Button size="md" variant="default" disabled={!enabled} style={{ flex: '0 1 160px' }}>
      {t('pdf.export')}
    </Button>
  );
  if (!enabled) {
    return (
      <Tooltip label={t('pdf.afterConfirm')} withArrow>
        <span style={{ display: 'inline-flex' }}>{button}</span>
      </Tooltip>
    );
  }
  const url = system ? systemReportPdfUrl : reportPdfUrl;
  return (
    <Menu position="top-end" withArrow width={300}>
      <Menu.Target>{button}</Menu.Target>
      <Menu.Dropdown>
        {system && (
          <Menu.Label
            data-testid="system-pdf-label"
            style={{ color: 'var(--ms-high-fg)', whiteSpace: 'normal' }}
          >
            {t('pdf.systemLabel')}
          </Menu.Label>
        )}
        <Menu.Label data-testid="pdf-heatmap-label">
          {heatmap
            ? t('pdf.withHeatmap', { name: classNameLower(heatmap.name_en) })
            : mainFindingClass(s.analysis?.predictions ?? []) === null
              ? t('pdf.noHeatmap')
              : t(system ? 'pdf.mainHeatmap' : 'pdf.defaultHeatmap')}
        </Menu.Label>
        {(['en', 'uk'] as const).map((lng) => (
          <Menu.Item
            key={lng}
            component="a"
            href={url(s.id, heatmap?.id ?? null, lng)}
            download
            data-testid={`${system ? 'system-pdf' : 'pdf'}-${lng}`}
          >
            {t(system ? `pdf.systemLang.${lng}` : `pdf.lang.${lng}`)}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export function Conclusion({ s, api }: { s: StudyDetail; api?: ReviewApi }) {
  const { t } = useTranslation('study');
  const [tab, setTab] = useState<'template' | 'en'>('template');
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
  const review = api?.review ?? null;
  const confirmed = review?.confirmed ?? null;
  const editable = Boolean(api && review?.editable);
  const rejected =
    api && editable && api.conclusionManual
      ? rejectedMentioned(api.conclusion, api.verdicts, s.analysis?.predictions ?? [])
      : [];
  return (
    <section
      aria-label={t('conclusion.region')}
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{t('conclusion.region')}</h2>
      <div role="tablist" style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'template'}
          style={tabStyle(tab === 'template')}
          onClick={() => setTab('template')}
        >
          {t('conclusion.tabTemplate')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'en'}
          style={tabStyle(tab === 'en')}
          onClick={() => setTab('en')}
        >
          {t('conclusion.tabModel')}
          {nFlagged ? ` · ${nFlagged} ⚠` : ''}
        </button>
      </div>
      {tab === 'template' ? (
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
            {s.summary ? (
              s.summary.split('\n').map((l) => <span key={l}>{l}</span>)
            ) : (
              <span style={{ color: 'var(--ms-muted)' }}>{t('dynamics.afterAnalysis')}</span>
            )}
          </div>
          <span data-testid="summary-note" style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
            {s.summaryNote ?? t('conclusion.summaryNote')}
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
              <span style={{ color: 'var(--ms-muted)' }}>{t('conclusion.noText')}</span>
            )}
          </div>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
            {t('conclusion.modelNote')}
            {nFlagged > 0 && t('conclusion.flagged', { count: nFlagged })}
            {nRemoved > 0 &&
              t('conclusion.removed', {
                count: nRemoved,
                reasons: [
                  ...new Set(
                    report!.removedSentences.map((r) =>
                      t(`conclusion.removedReason.${r.reason}`, { defaultValue: r.reason }),
                    ),
                  ),
                ].join(', '),
              })}
          </span>
        </>
      )}

      {api && (
        <>
          <Textarea
            label={t('conclusion.doctor')}
            description={
              api.conclusionEdited || review?.conclusion
                ? undefined
                : t('conclusion.doctorHint', {
                    lang: t(`common:lang.${review?.templateLang === 'uk' ? 'ukFull' : 'enFull'}`),
                  })
            }
            placeholder={t('conclusion.doctorPlaceholder')}
            rows={5}
            value={api.conclusion}
            readOnly={!editable}
            maxLength={4000}
            onChange={(e) => api.editConclusion(e.currentTarget.value)}
            styles={{ label: { fontSize: 13, color: 'var(--ms-muted)', fontWeight: 400 } }}
          />
          {rejected.length > 0 && (
            <Alert color="yellow" variant="light" p="xs" data-testid="rejected-in-conclusion" role="status">
              {t('conclusion.rejectedInText', {
                list: rejected.map((p) => classNameLower(p.name_en)).join(', '),
              })}
            </Alert>
          )}
          <span
            data-testid="save-state"
            role={api.save.kind === 'error' ? 'alert' : undefined}
            style={{
              fontSize: 12,
              minHeight: 16,
              color: api.save.kind === 'error' ? 'var(--ms-high-fg)' : 'var(--ms-faint)',
            }}
          >
            {saveLabel(api.save) ||
              (review?.updated
                ? t('save.savedBy', { login: review.updated.login, time: hm(review.updated.at) })
                : '')}
          </span>
        </>
      )}

      {confirmed && (
        <div
          role="status"
          style={{
            background: 'var(--ms-low-bg)',
            border: '1px solid var(--ms-low-bd)',
            borderRadius: 10,
            padding: '10px 14px',
            color: 'var(--ms-low-fg)',
            fontSize: 13,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '8px 14px',
          }}
        >
          <span style={{ flex: '1 1 200px' }}>
            {t('conclusion.confirmed', { login: confirmed.login, time: hm(confirmed.at) })}
          </span>
          <Link to="/" style={{ color: '#B5F0CF', fontWeight: 600 }}>
            {t('common:notFound.toWorklist')}
          </Link>
          {review?.canUnconfirm && api && <UnconfirmButton api={api} />}
        </div>
      )}
    </section>
  );
}

export function ReviewActions({
  s,
  api,
  heatmap,
}: {
  s: StudyDetail;
  api: ReviewApi;
  heatmap?: Prediction | null;
}) {
  const { t } = useTranslation('study');
  const [error, setError] = useState<string | null>(null);
  const review = api.review;
  const confirmed = review?.confirmed ?? null;
  const editable = Boolean(review?.editable);
  return (
    <div className="ms-sticky-actions" data-testid="study-actions">
      {error && (
        <Alert
          color="red"
          variant="light"
          withCloseButton
          onClose={() => setError(null)}
          style={{ flexBasis: '100%' }}
        >
          {error}
        </Alert>
      )}
      {!confirmed && (
        <Button
          size="md"
          style={{ flex: '1 1 180px' }}
          disabled={!editable}
          loading={api.busy}
          onClick={() => {
            setError(null);
            api.confirm(heatmap?.id ?? null).catch((e: unknown) => setError(errorText(e)));
          }}
        >
          {t('conclusion.confirm')}
        </Button>
      )}
      <PdfButton s={s} confirmed={Boolean(confirmed)} heatmap={heatmap ?? null} />
    </div>
  );
}
