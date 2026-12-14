import { Alert, Skeleton } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { errorText, send, useAnalysisSettings, useModelCard } from '../../api/client';
import { InputCheck } from '../InputCheck';
import { RadiologistMetrics } from '../RadiologistMetrics';
import type { AnalysisSettingsState } from '../../api/types';
import { intlLocale } from '../../i18n';
import { dateTimeLabel, num } from '../../lib/format';

export const METHODS = ['f1', 'youden', 'spec90'] as const;
export const DISPLAY_METHODS = ['spec90', 'risk'] as const;

const pct = (x: number | undefined | null, d = 0) =>
  x === undefined || x === null
    ? '-'
    : new Intl.NumberFormat(intlLocale(), {
        style: 'percent',
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      }).format(x);
const f3 = (x: number | null | undefined) => (typeof x === 'number' ? num(x, 3) : '-');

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

export function ModelSection() {
  const { t } = useTranslation('admin');
  const qc = useQueryClient();
  const { data: m, isLoading } = useModelCard();
  const { data: st } = useAnalysisSettings();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = async (
    body: { thresholdMethod?: string; triageTarget?: string; displayMethod?: string },
    what: string,
  ) => {
    setError(null);
    setSaved(null);
    setBusy(true);
    try {
      const r = await send<AnalysisSettingsState>('PUT', '/api/admin/settings', body);
      qc.setQueryData(['admin', 'settings'], r);
      setSaved(t('settings.saved', { what }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const eff = st?.effective;
  const points = m?.triagePoints ?? {};
  return (
    <>
      <section aria-label={t('model.title')} className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('model.title')}</h2>
        {isLoading ? (
          <Skeleton height={120} />
        ) : !m?.available ? (
          <Alert color="red" variant="light" title={t('model.unavailable')}>
            {m?.error ?? t('model.noAnswer')}
          </Alert>
        ) : (
          <dl className="ms-dl" data-testid="model-card">
            <dt>{t('model.classifier')}</dt>
            <dd>
              {t('model.classifierValue', { arch: m.classifier?.arch ?? '-' })}
              {m.classifier?.paramsM ? t('model.params', { n: num(m.classifier.paramsM, 2) }) : ''}
            </dd>
            <dt>{t('model.text')}</dt>
            <dd>
              {m.nlp?.decoder ? t('model.decoder', { decoder: m.nlp.decoder }) : '-'}
              {m.nlp?.loaded === false ? t('model.notLoaded') : ''}
            </dd>
            <dt>{t('model.aurocAuto')}</dt>
            <dd>
              {f3(m.metrics?.valMacroAuroc)} / {f3(m.metrics?.testMacroAuroc)} /{' '}
              {f3(m.metrics?.nihMacroAuroc10)}
              <span style={{ color: 'var(--ms-muted)' }}>{t('model.nihNote')}</span>
            </dd>
            <dt>{t('model.bundle')}</dt>
            <dd style={{ overflowWrap: 'anywhere' }}>
              {m.classifier?.run ?? '-'} · md5 {m.classifier?.weightsMd5?.slice(0, 8) ?? '-'}
              {m.runtimeInSync === false && (
                <span style={{ color: 'var(--ms-high-fg)' }}>{t('model.runtimeMismatch')}</span>
              )}
            </dd>
            <dt>{t('model.service')}</dt>
            <dd>
              {t('model.serviceValue', {
                version: m.inferenceVersion ?? '-',
                device: m.device?.toUpperCase() ?? '-',
                guard: m.guardVersion ?? '-',
              })}
            </dd>
          </dl>
        )}
        {m?.available && m.radiologist && <RadiologistMetrics r={m.radiologist} />}
        {m?.available && m.inputCheck && <InputCheck c={m.inputCheck} />}
      </section>

      <section aria-label={t('threshold.title')} className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('threshold.title')}</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {METHODS.filter((id) => !m?.thresholdMethods || m.thresholdMethods.includes(id)).map((id) => (
            <Choice
              key={id}
              testId={`method-${id}`}
              on={eff?.thresholdMethod === id}
              title={t(`methods.${id}.title`)}
              desc={t(`methods.${id}.desc`)}
              disabled={busy || !eff}
              onClick={() =>
                eff?.thresholdMethod !== id &&
                void change({ thresholdMethod: id }, t('threshold.changed', { method: t(`method.${id}`) }))
              }
            />
          ))}
        </div>
      </section>

      <section aria-label={t('display.title')} className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('display.title')}</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {DISPLAY_METHODS.map((id) => (
            <Choice
              key={id}
              testId={`display-${id}`}
              on={st?.displayMethod === id}
              title={t(`display.${id}.title`)}
              desc={t(`display.${id}.desc`)}
              disabled={busy || !st}
              onClick={() =>
                st?.displayMethod !== id &&
                void change({ displayMethod: id }, t('display.changed', { method: t(`display.${id}.title`) }))
              }
            />
          ))}
        </div>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('display.note')}</span>
      </section>

      <section aria-label={t('triage.title')} className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('triage.title')}</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['0.95', '0.98'].map((tg) => (
            <Choice
              key={tg}
              testId={`target-${tg}`}
              on={eff?.triageTarget === tg}
              title={t('triage.sensitivity', { pct: pct(Number(tg)) })}
              desc={t('triage.desc', {
                deferred: pct(points[tg]?.deferred_share, 1),
                spec: pct(points[tg]?.specificity),
              })}
              disabled={busy || !eff}
              onClick={() =>
                eff?.triageTarget !== tg &&
                void change({ triageTarget: tg }, t('triage.changed', { pct: pct(Number(tg)) }))
              }
            />
          ))}
        </div>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('triage.note')}</span>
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
                ? t('settings.changedBy', { login: st.updatedBy ?? '-', date: dateTimeLabel(st.updatedAt) })
                : t('settings.defaults', {
                    method: t(`method.${st.defaults.thresholdMethod}`, {
                      defaultValue: st.defaults.thresholdMethod,
                    }),
                    pct: pct(Number(st.defaults.triageTarget)),
                  })}
            </span>
            {st.usage.length > 0 && (
              <span>
                {t('settings.usage')}{' '}
                {st.usage
                  .map(
                    (u) =>
                      `${t(`method.${u.thresholdMethod}`, { defaultValue: u.thresholdMethod })} · ${u.triageTarget ? pct(u.triageTarget) : '-'} · ${t(`display.${u.displayMethod ?? 'risk'}.short`)}: ${u.studies}`,
                  )
                  .join('; ')}
                . {t('settings.notRecomputed')}
              </span>
            )}
          </div>
        )}
      </section>
    </>
  );
}
