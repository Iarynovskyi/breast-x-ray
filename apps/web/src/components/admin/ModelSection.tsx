import { Alert, Skeleton } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiError, send, useAnalysisSettings, useModelCard } from '../../api/client';
import type { AnalysisSettingsState } from '../../api/types';
import { dateTimeLabel } from '../../lib/format';

export const METHODS: { id: string; title: string; desc: string }[] = [
  {
    id: 'f1',
    title: 'Баланс (F1) — за замовчуванням',
    desc: 'Найкращий компроміс між пропусками і хибними тривогами.',
  },
  {
    id: 'youden',
    title: 'Youden',
    desc: 'Рівна вага чутливості і специфічності: більше «виявлено», більше хибних тривог.',
  },
  { id: 'spec90', title: 'Висока специфічність (90%)', desc: 'Менше хибних тривог, але більше пропусків.' },
];
const METHOD_SHORT: Record<string, string> = { f1: 'F1', youden: 'Youden', spec90: 'специфічність 90%' };

const pct = (x: number | undefined | null, d = 0) =>
  x === undefined || x === null ? '—' : `${(x * 100).toFixed(d)}%`;
const f3 = (x: number | null | undefined) => (typeof x === 'number' ? x.toFixed(3) : '—');

function Choice({
  on,
  title,
  desc,
  onClick,
  disabled,
  testId,
}: {
  on: boolean;
  title: string;
  desc: string;
  onClick: () => void;
  disabled: boolean;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="ms-choice"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 4,
        textAlign: 'left',
        padding: '12px 14px',
        borderRadius: 10,
        font: 'inherit',
        color: 'var(--ms-text)',
        cursor: disabled ? 'wait' : 'pointer',
        background: on ? 'var(--ms-surface-active)' : 'var(--ms-sidebar)',
        border: `1px solid ${on ? 'var(--ms-accent)' : 'var(--ms-border-strong)'}`,
        flex: 1,
      }}
    >
      <span style={{ fontWeight: 600 }}>{title}</span>
      <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{desc}</span>
    </button>
  );
}

/** Картка моделі з сервісу моделі, режим порогу «виявлено» і ціль сортування (діють на нові дослідження). */
export function ModelSection() {
  const qc = useQueryClient();
  const { data: m, isLoading } = useModelCard();
  const { data: st } = useAnalysisSettings();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = async (body: { thresholdMethod?: string; triageTarget?: string }, what: string) => {
    setError(null);
    setSaved(null);
    setBusy(true);
    try {
      const r = await send<AnalysisSettingsState>('PUT', '/api/admin/settings', body);
      qc.setQueryData(['admin', 'settings'], r);
      setSaved(`${what}. Діє на нові дослідження; вже оцінені лишаються з попередніми налаштуваннями.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Сервер недоступний. Спробуйте ще раз.');
    } finally {
      setBusy(false);
    }
  };

  const eff = st?.effective;
  const points = m?.triagePoints ?? {};
  return (
    <>
      <section aria-label="Модель" className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Модель</h2>
        {isLoading ? (
          <Skeleton height={120} />
        ) : !m?.available ? (
          <Alert color="red" variant="light" title="Сервіс моделі недоступний">
            {m?.error ?? 'Немає відповіді від сервісу моделі.'}
          </Alert>
        ) : (
          <dl className="ms-dl" data-testid="model-card">
            <dt>Класифікатор</dt>
            <dd>
              {m.classifier?.arch ?? '—'}, 14 станів
              {m.classifier?.paramsM ? ` · ${m.classifier.paramsM} млн параметрів` : ''}
            </dd>
            <dt>Генерація тексту</dt>
            <dd>
              {m.nlp?.decoder ? `декодер ${m.nlp.decoder}` : '—'}
              {m.nlp?.loaded === false ? ' (не завантажено)' : ''}
            </dd>
            <dt>Macro AUROC (val / test MIMIC / NIH)</dt>
            <dd>
              {f3(m.metrics?.valMacroAuroc)} / {f3(m.metrics?.testMacroAuroc)} /{' '}
              {f3(m.metrics?.nihMacroAuroc10)}
              <span style={{ color: 'var(--ms-muted)' }}> (NIH — 10 станів)</span>
            </dd>
            <dt>Версія пакета</dt>
            <dd style={{ overflowWrap: 'anywhere' }}>
              {m.classifier?.run ?? '—'} · md5 {m.classifier?.weightsMd5?.slice(0, 8) ?? '—'}
              {m.runtimeInSync === false && (
                <span style={{ color: 'var(--ms-high-fg)' }}> · рантайм не збігається з пакетом</span>
              )}
            </dd>
            <dt>Сервіс моделі</dt>
            <dd>
              версія {m.inferenceVersion ?? '—'} · {m.device?.toUpperCase() ?? '—'} · захист входу v
              {m.guardVersion ?? '—'}
            </dd>
          </dl>
        )}
      </section>

      <section aria-label="Поріг «виявлено»" className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Поріг «виявлено»</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {METHODS.filter((x) => !m?.thresholdMethods || m.thresholdMethods.includes(x.id)).map((x) => (
            <Choice
              key={x.id}
              testId={`method-${x.id}`}
              on={eff?.thresholdMethod === x.id}
              title={x.title}
              desc={x.desc}
              disabled={busy || !eff}
              onClick={() =>
                eff?.thresholdMethod !== x.id &&
                void change({ thresholdMethod: x.id }, `Поріг: ${METHOD_SHORT[x.id]}`)
              }
            />
          ))}
        </div>
      </section>

      <section aria-label="Сортування" className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Сортування: «можна відкласти»</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['0.95', '0.98'].map((t) => (
            <Choice
              key={t}
              testId={`target-${t}`}
              on={eff?.triageTarget === t}
              title={`Чутливість ${Math.round(Number(t) * 100)}%`}
              desc={`відкладає ~${pct(points[t]?.deferred_share, 1)} знімків; специфічність ${pct(points[t]?.specificity)}`}
              disabled={busy || !eff}
              onClick={() =>
                eff?.triageTarget !== t &&
                void change({ triageTarget: t }, `Ціль сортування: ${Math.round(Number(t) * 100)}%`)
              }
            />
          ))}
        </div>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
          Числа з валідаційної вибірки MIMIC. У популяції з меншою часткою хворих система відкладатиме більше
          знімків. 98% — менше пропущених патологій, але менше знімків «можна відкласти».
        </span>
        {saved && (
          <Alert
            color="green"
            variant="light"
            withCloseButton
            onClose={() => setSaved(null)}
            data-testid="settings-saved"
          >
            {saved}
          </Alert>
        )}
        {error && (
          <Alert color="red" variant="light" withCloseButton onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {st && (
          <div
            style={{
              color: 'var(--ms-muted)',
              fontSize: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
            data-testid="settings-usage"
          >
            <span>
              {st.updatedAt
                ? `Змінено: ${st.updatedBy ?? '—'}, ${dateTimeLabel(st.updatedAt)}.`
                : `Не змінювались: діють значення сервісу моделі (${METHOD_SHORT[st.defaults.thresholdMethod] ?? st.defaults.thresholdMethod}, ${Math.round(Number(st.defaults.triageTarget) * 100)}%).`}
            </span>
            {st.usage.length > 0 && (
              <span>
                Дослідження оцінено з налаштуваннями:{' '}
                {st.usage
                  .map(
                    (u) =>
                      `${METHOD_SHORT[u.thresholdMethod] ?? u.thresholdMethod} · ${u.triageTarget ? Math.round(u.triageTarget * 100) : '—'}% — ${u.studies}`,
                  )
                  .join('; ')}
                . Старі дослідження не перераховуються.
              </span>
            )}
          </div>
        )}
      </section>
    </>
  );
}
