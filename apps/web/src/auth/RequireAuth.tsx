import { useTranslation } from 'react-i18next';
import { Loader } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';

import type { Role } from '../api/types';
import { Disclaimer } from '../components/Disclaimer';
import { afterLogout } from './access';
import { useAuth } from './AuthProvider';

export function RequireAuth({
  children,
  roles,
  allowPendingPassword = false,
}: {
  children: ReactNode;
  roles?: readonly Role[];
  allowPendingPassword?: boolean;
}) {
  const { me, loading, hasRole, reason } = useAuth();
  const loc = useLocation();
  if (loading) {
    return (
      <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}>
        <Loader />
      </div>
    );
  }
  if (!me) {
    if (reason === 'logout') return <Navigate to={afterLogout(loc.pathname)} replace />;
    const next = `${loc.pathname}${loc.search}`;
    return <Navigate to={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`} replace />;
  }
  if (me.user.mustChangePassword && !allowPendingPassword) return <Navigate to="/change-password" replace />;
  if (roles && !hasRole(...roles)) return <Forbidden />;
  return <>{children}</>;
}

export function Forbidden() {
  const { t } = useTranslation('auth');
  return (
    <div style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 style={{ margin: 0, fontSize: 20 }}>{t('forbidden.title')}</h1>
      <span style={{ color: 'var(--ms-muted)' }}>{t('forbidden.text')}</span>
      <Link to="/">{t('common:notFound.toWorklist')}</Link>
      <Disclaimer />
    </div>
  );
}
