import { Alert, Button, Group, Menu, Modal, Text, Textarea, Tooltip } from '@mantine/core';
import { useState } from 'react';
import { Link } from 'react-router';

import { ApiError, reportPdfUrl } from '../../api/client';
import type { Prediction, StudyDetail } from '../../api/types';
import type { ReviewApi, SaveState } from './useReview';
import { rejectedMentioned } from '../../lib/conclusion';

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

const two = (n: number) => String(n).padStart(2, '0');
const hm = (iso: string | Date) => {
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

export function saveLabel(s: SaveState): string {
  switch (s.kind) {
    case 'pending':
      return 'Є незбережені зміни…';
    case 'saving':
      return 'Зберігаю…';
    case 'saved':
      return `Чернетку збережено о ${hm(s.at)}`;
    case 'error':
      return `Не збережено: ${s.message}`;
    default:
      return '';
  }
}

/** «Скасувати підтвердження»: причина обов’язкова (у журнал дій). */
function UnconfirmButton({ api }: { api: ReviewApi }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const until = api.review?.unconfirmUntil;
  return (
    <>
      <Button variant="subtle" size="xs" onClick={() => setOpen(true)}>
        Скасувати підтвердження
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title="Скасувати підтвердження" centered>
        <Text size="sm" mb="sm">
          Дослідження повернеться в роботу, висновок і оцінки збережуться. Причина потрапить у журнал дій.
          {until && ` Автор може скасувати до ${hm(until)} наступного дня.`}
        </Text>
        <Textarea
          label="Причина"
          placeholder="Наприклад: уточнюю висновок після консультації"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          error={error}
          data-autofocus
        />
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setOpen(false)}>
            Відмінити
          </Button>
          <Button
            color="red"
            loading={api.busy}
            onClick={() => {
              if (reason.trim().length < 5) {
                setError('Вкажіть причину (щонайменше 5 символів)');
                return;
              }
              api
                .unconfirm(reason.trim())
                .then(() => {
                  setOpen(false);
                  setReason('');
                  setError(null);
                })
                .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'Не вдалося скасувати'));
            }}
          >
            Скасувати підтвердження
          </Button>
        </Group>
      </Modal>
    </>
  );
}

/** «Експорт PDF»: лише після підтвердження; за вибором — з тепловою картою вибраного стану. */
function PdfButton({
  s,
  enabled,
  heatmap,
}: {
  s: StudyDetail;
  enabled: boolean;
  heatmap: Prediction | null;
}) {
  const button = (
    <Button size="md" variant="default" disabled={!enabled} style={{ flex: '0 1 160px' }}>
      Експорт PDF
    </Button>
  );
  if (!enabled) {
    return (
      <Tooltip label="PDF доступний після підтвердження висновку" withArrow>
        <span style={{ display: 'inline-flex' }}>{button}</span>
      </Tooltip>
    );
  }
  return (
    <Menu position="top-end" withArrow>
      <Menu.Target>{button}</Menu.Target>
      <Menu.Dropdown>
        <Menu.Item component="a" href={reportPdfUrl(s.id)} download>
          Без теплової карти
        </Menu.Item>
        {heatmap && (
          <Menu.Item component="a" href={reportPdfUrl(s.id, heatmap.id)} download>
            З тепловою картою: {heatmap.name_uk.toLowerCase()}
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

export function Conclusion({
  s,
  api,
  heatmap,
}: {
  s: StudyDetail;
  api?: ReviewApi;
  /** Стан, вибраний для теплової карти (пропонується в PDF). */
  heatmap?: Prediction | null;
}) {
  const [tab, setTab] = useState<'ua' | 'en'>('ua');
  const [error, setError] = useState<string | null>(null);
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
  // текст редагували вручну — чернетка з шаблону не оновлюється, тож підказати про стани з «Не згоден» у тексті
  const rejected =
    api && editable && api.conclusionManual
      ? rejectedMentioned(api.conclusion, api.verdicts, s.analysis?.predictions ?? [])
      : [];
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
          <span data-testid="summary-note" style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
            {s.summaryNote ?? 'Сформовано за шаблоном з результатів класифікації.'}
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

      {api && (
        <>
          <Textarea
            label="Висновок лікаря"
            description={
              api.conclusionEdited || review?.conclusion
                ? undefined
                : 'Початковий текст — український шаблон; відредагуйте або допишіть'
            }
            placeholder="Відредагуйте або допишіть висновок"
            rows={5}
            value={api.conclusion}
            readOnly={!editable}
            maxLength={4000}
            onChange={(e) => api.editConclusion(e.currentTarget.value)}
            styles={{ label: { fontSize: 13, color: 'var(--ms-muted)', fontWeight: 400 } }}
          />
          {rejected.length > 0 && (
            <Alert color="yellow" variant="light" p="xs" data-testid="rejected-in-conclusion" role="status">
              Висновок містить стан, з яким ви не погодились:{' '}
              {rejected.map((p) => p.name_uk.toLocaleLowerCase('uk-UA')).join(', ')}. Ви редагували текст
              вручну, тому він не змінюється сам — виправте його, якщо треба.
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
              (review?.updated ? `Збережено: ${review.updated.login}, ${hm(review.updated.at)}` : '')}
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
            Підтверджено лікарем {confirmed.login} о {hm(confirmed.at)}. Дослідження лишається в списку зі
            статусом «Переглянуто».
          </span>
          <Link to="/" style={{ color: '#B5F0CF', fontWeight: 600 }}>
            До робочого списку
          </Link>
          {review?.canUnconfirm && api && <UnconfirmButton api={api} />}
        </div>
      )}

      {error && (
        <Alert color="red" variant="light" withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {api && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {!confirmed && (
            <Button
              size="md"
              style={{ flex: '1 1 180px' }}
              disabled={!editable}
              loading={api.busy}
              onClick={() => {
                setError(null);
                api
                  .confirm(heatmap?.id ?? null)
                  .catch((e: unknown) =>
                    setError(e instanceof ApiError ? e.message : 'Не вдалося підтвердити'),
                  );
              }}
            >
              Підтвердити висновок
            </Button>
          )}
          <PdfButton s={s} enabled={Boolean(confirmed)} heatmap={heatmap ?? null} />
        </div>
      )}
    </section>
  );
}
