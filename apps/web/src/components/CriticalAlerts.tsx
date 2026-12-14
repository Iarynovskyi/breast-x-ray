import { classNameLower } from '../lib/format';
import { useTranslation } from 'react-i18next';
import { CloseButton } from '@mantine/core';
import { Link } from 'react-router';

import { dismissAlert, useCriticalAlerts } from '../lib/alerts';

const label = (n: number) => `№${String(n).padStart(4, '0')}`;

export function CriticalAlerts() {
  const { t } = useTranslation();
  const alerts = useCriticalAlerts();
  if (!alerts.length) return null;
  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="critical-alerts"
      style={{
        position: 'fixed',
        top: 12,
        right: 12,
        zIndex: 400,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        maxWidth: 'min(380px, calc(100vw - 24px))',
      }}
    >
      {alerts.map((a) => (
        <div
          key={a.studyId}
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'var(--ms-high-card)',
            border: '2px solid var(--ms-high-bd)',
            color: 'var(--ms-high-fg)',
            boxShadow: '0 6px 20px rgba(0,0,0,0.35)',
          }}
        >
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <b>{t('alerts.title', { number: label(a.number) })}</b>
            <span style={{ fontSize: 13 }}>
              {t('alerts.critical', { list: a.critical.map(classNameLower).join(', ') })}
            </span>
            <Link
              to={`/studies/${a.studyId}`}
              onClick={() => dismissAlert(a.studyId)}
              style={{ fontSize: 13 }}
            >
              {t('alerts.open')}
            </Link>
          </div>
          <CloseButton
            aria-label={t('alerts.close', { number: label(a.number) })}
            onClick={() => dismissAlert(a.studyId)}
          />
        </div>
      ))}
    </div>
  );
}
