import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';

import { useSummary } from '../api/client';
import type { LiveState } from '../api/events';
import { useAuth } from '../auth/AuthProvider';
import { Logo } from './Logo';
import { ModelDownBanner, SidebarFooter } from './SidebarFooter';

export { initials } from './SidebarFooter';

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

export function Layout({ live, children }: { live: LiveState; children: ReactNode }) {
  const { t } = useTranslation();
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
    <div className="ms-shell">
      <nav aria-label={t('menu.region')} className="ms-nav">
        <div className="ms-nav-brand">
          <Logo />
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontWeight: 700, fontSize: 16 }}>MediScan</span>
            <span style={{ fontSize: 12, color: 'var(--ms-muted)' }}>{t('menu.localServer')}</span>
          </div>
        </div>
        <div className="ms-nav-links">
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
            <span style={{ flex: 1 }}>{t('menu.worklist')}</span>
            {high > 0 && (
              <span
                aria-label={t('menu.highUnreviewed', { count: high })}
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
              <span>{t('menu.upload')}</span>
            </NavLink>
          )}
          {hasRole('doctor', 'admin') &&
            item(
              '/stats',
              t('menu.stats'),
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
              t('menu.admin'),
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
            t('menu.about'),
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
        </div>
        <div className="ms-nav-spacer" />
        <SidebarFooter live={live} />
      </nav>
      <main className="ms-main">
        <ModelDownBanner />
        {children}
      </main>
    </div>
  );
}
