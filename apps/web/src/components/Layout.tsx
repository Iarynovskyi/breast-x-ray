import { ActionIcon, Tooltip, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { useHealth, useSummary } from '../api/client';
import type { LiveState } from '../api/events';

const navItem = (active: boolean, disabled = false): React.CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '10px 12px',
  borderRadius: 8,
  textDecoration: 'none',
  fontWeight: active ? 600 : 400,
  background: active ? 'var(--ms-surface-active)' : 'transparent',
  color: disabled ? 'var(--ms-faint)' : active ? 'var(--ms-text)' : 'var(--ms-text-soft)',
  cursor: disabled ? 'not-allowed' : 'pointer',
});

function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="7" fill="none" stroke="#5B9DFF" strokeWidth="2" />
      <path
        d="M8 14h4l2-5 3 10 2-5h2"
        fill="none"
        stroke="#5B9DFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Dot({ ok }: { ok: boolean | undefined }) {
  const color = ok === undefined ? 'var(--ms-faint)' : ok ? 'var(--ms-ok)' : 'var(--ms-high-fg)';
  return (
    <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: color, flex: '0 0 8px' }} />
  );
}

function SystemStatus({ live }: { live: LiveState }) {
  const { data: h } = useHealth();
  const line = (ok: boolean | undefined, text: string) => (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ms-text-soft)' }}
    >
      <Dot ok={ok} />
      <span>{text}</span>
    </div>
  );
  const orthanc = h?.orthanc;
  return (
    <div
      aria-label="Стан системи"
      style={{
        border: '1px solid var(--ms-border)',
        borderRadius: 10,
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {line(
        orthanc?.ok,
        orthanc?.ok
          ? `DICOM-вузол ${orthanc.aet ?? 'MEDISCAN'}:${orthanc.dicomPort ?? 4242}`
          : 'Orthanc недоступний',
      )}
      {line(h?.inference.ok, h?.inference.ok ? 'Модель: CPU, готова' : 'Модель недоступна')}
      {line(
        live === 'live' ? true : live === 'reconnecting' ? false : undefined,
        live === 'live' ? 'Оновлення наживо' : 'Підключення…',
      )}
    </div>
  );
}

function ThemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('dark');
  const next = scheme === 'dark' ? 'light' : 'dark';
  return (
    <Tooltip label={next === 'light' ? 'Світла тема' : 'Темна тема'}>
      <ActionIcon
        variant="default"
        size="lg"
        aria-label={next === 'light' ? 'Увімкнути світлу тему' : 'Увімкнути темну тему'}
        onClick={() => setColorScheme(next)}
      >
        {scheme === 'dark' ? (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </svg>
        ) : (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z" />
          </svg>
        )}
      </ActionIcon>
    </Tooltip>
  );
}

/** Бічне меню + основна область (робочий список). Сторінки фаз 2–4 видно, але вони неактивні. */
export function Layout({ live, children }: { live: LiveState; children: ReactNode }) {
  const { data: summary } = useSummary();
  const disabledItem = (label: string, phase: number, icon: ReactNode) => (
    <Tooltip label={`${label} — у фазі ${phase}`} position="right" withArrow>
      <span style={navItem(false, true)} aria-disabled="true">
        {icon}
        <span>{label}</span>
      </span>
    </Tooltip>
  );
  return (
    <div style={{ minHeight: '100vh', display: 'flex' }}>
      <nav
        aria-label="Головне меню"
        style={{
          flex: '0 0 232px',
          boxSizing: 'border-box',
          background: 'var(--ms-sidebar)',
          borderRight: '1px solid var(--ms-border)',
          padding: '20px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          position: 'sticky',
          top: 0,
          height: '100vh',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 10px 18px' }}>
          <Logo />
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontWeight: 700, fontSize: 16 }}>MediScan</span>
            <span style={{ fontSize: 12, color: 'var(--ms-muted)' }}>локальний сервер</span>
          </div>
        </div>
        <NavLink to="/" style={({ isActive }) => navItem(isActive)} end>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M4 6h16M4 12h16M4 18h10" />
          </svg>
          <span style={{ flex: 1 }}>Робочий список</span>
          {summary && summary.byRisk.high > 0 && (
            <span
              aria-label={`Першочергових: ${summary.byRisk.high}`}
              style={{
                background: 'var(--ms-high-bg)',
                color: 'var(--ms-high-fg)',
                borderRadius: 10,
                padding: '1px 8px',
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              {summary.byRisk.high}
            </span>
          )}
        </NavLink>
        {disabledItem(
          'Завантаження',
          3,
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
          </svg>,
        )}
        {disabledItem(
          'Статистика',
          4,
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M5 20V10M12 20V4M19 20v-7" />
          </svg>,
        )}
        {disabledItem(
          'Адміністрування',
          4,
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
          </svg>,
        )}
        <div style={{ flex: 1, minHeight: 24 }} />
        <SystemStatus live={live} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 6px 0' }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--ms-faint)' }}>Вхід і ролі — у фазі 2</span>
          <ThemeToggle />
        </div>
      </nav>
      <main
        style={{
          flex: '1 1 auto',
          minWidth: 0,
          boxSizing: 'border-box',
          padding: '24px 28px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        {children}
      </main>
    </div>
  );
}
