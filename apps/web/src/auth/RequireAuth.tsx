import { Loader } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';

import type { Role } from '../api/types';
import { Disclaimer } from '../components/Disclaimer';
import { afterLogout } from './access';
import { useAuth } from './AuthProvider';

/**
 * Захищений маршрут: без входу — на /login (після тайм-ауту — з поверненням назад, після «Вийти» — без), поки пароль
 * не змінено — на /change-password,
 * без потрібної ролі — пояснення замість сторінки.
 */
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
    // «Вийти» — на чисту сторінку входу: наступний користувач не має потрапити на сторінку попереднього
    // (з телефонної сторінки /m — назад на неї: це той самий телефон лаборанта)
    if (reason === 'logout') return <Navigate to={afterLogout(loc.pathname)} replace />;
    const next = `${loc.pathname}${loc.search}`;
    return <Navigate to={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`} replace />;
  }
  if (me.user.mustChangePassword && !allowPendingPassword) return <Navigate to="/change-password" replace />;
  if (roles && !hasRole(...roles)) return <Forbidden />;
  return <>{children}</>;
}

export function Forbidden() {
  return (
    <div style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 style={{ margin: 0, fontSize: 20 }}>Недостатньо прав</h1>
      <span style={{ color: 'var(--ms-muted)' }}>
        Результати моделі й висновки доступні лише лікарям. Якщо це помилка, зверніться до адміністратора.
      </span>
      <Link to="/">До робочого списку</Link>
      <Disclaimer />
    </div>
  );
}
