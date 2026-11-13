import { ActionIcon, Switch, Tooltip, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';

import { useHealth, useSummary } from '../api/client';
import type { LiveState } from '../api/events';
import { useAuth } from '../auth/AuthProvider';
import { setAlertsEnabled, useAlertsEnabled } from '../lib/alerts';
import { Logo } from './Logo';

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

/** «radiolog1» -> «RA»; «ivan.petrenko» -> «IP». */
export function initials(login: string): string {
  const parts = login.split(/[._-]+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : login.slice(0, 2);
  return s.toUpperCase();
}

function UserBlock() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  if (!me) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 6px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span
          aria-hidden
          style={{
            width: 34,
            height: 34,
            flex: '0 0 34px',
            borderRadius: 17,
            background: '#243246',
            color: '#B5D2FF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 700,
            fontSize: 13,
          }}
        >
          {initials(me.user.login)}
        </span>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <span
            data-testid="current-user"
            style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {me.user.login}
          </span>
          <span style={{ fontSize: 12, color: 'var(--ms-muted)' }}>{me.user.rolesUk.join(', ')}</span>
        </div>
        <ThemeToggle />
      </div>
      <div style={{ display: 'flex', gap: 14, fontSize: 12, paddingLeft: 44, whiteSpace: 'nowrap' }}>
        <button type="button" className="ms-linkbtn" onClick={() => navigate('/change-password')}>
          Змінити пароль
        </button>
        <button type="button" className="ms-linkbtn" onClick={() => void logout()}>
          Вийти
        </button>
      </div>
      {me.user.roles.includes('doctor') && <AlertsToggle />}
    </div>
  );
}

/**
 * Бічне меню + основна область (робочий список). Пункти — за роллю: недоступні ролі не показуються; сторінки
 * фаз 3–4 видно неактивними.
 */
export function Layout({ live, children }: { live: LiveState; children: ReactNode }) {
  const { data: summary } = useSummary();
  const { hasRole } = useAuth();
  const high = summary?.byRisk?.high ?? 0;
  const item = (to: string, label: string, icon: ReactNode) => (
    <NavLink to={to} style={({ isActive }) => navItem(isActive)}>
      {icon}
      <span>{label}</span>
    </NavLink>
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
          {high > 0 && (
            <span
              aria-label={`Першочергових, не переглянуто: ${high}`}
              style={{
                background: 'var(--ms-high-bg)',
                color: 'var(--ms-high-fg)',
                borderRadius: 10,
                padding: '1px 8px',
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              {high}
            </span>
          )}
        </NavLink>
        {hasRole('doctor', 'technician') && (
          <NavLink to="/upload" style={({ isActive }) => navItem(isActive)}>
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
            </svg>
            <span>Завантаження</span>
          </NavLink>
        )}
        {hasRole('doctor', 'admin') &&
          item(
            '/stats',
            'Статистика',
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
        {hasRole('admin') &&
          item(
            '/admin',
            'Адміністрування',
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
        {item(
          '/about',
          'Про систему',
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
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v6M12 7.5v.5" />
          </svg>,
        )}
        <div style={{ flex: 1, minHeight: 24 }} />
        <SystemStatus live={live} />
        <UserBlock />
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

/** Сигнал про новий першочерговий знімок з критичним станом (звук + плашка); налаштування — у цьому браузері. */
function AlertsToggle() {
  const on = useAlertsEnabled();
  return (
    <Switch
      size="xs"
      checked={on}
      onChange={(e) => setAlertsEnabled(e.currentTarget.checked)}
      // підпис Mantine — span, тож доступна назва поля — явно
      aria-label="Сигнал: критичний першочерговий"
      label="Сигнал: критичний першочерговий"
      description="звук і плашка, коли модель вважає ймовірним пневмоторакс, випіт чи набряк"
      styles={{ root: { paddingLeft: 44 }, label: { fontSize: 12 }, description: { fontSize: 11 } }}
    />
  );
}
