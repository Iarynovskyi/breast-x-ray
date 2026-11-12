import { Alert, Button, PasswordInput, TextInput } from '@mantine/core';
import { type FormEvent, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';

import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { DISCLAIMER } from '../components/Disclaimer';
import { Logo } from '../components/Logo';

/** Куди повернутися після входу: лише внутрішній шлях застосунку (не зовнішня адреса). */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/login')) return '/';
  return next;
}

/** Сторінка входу (макет Login.dc.html). */
export function LoginPage() {
  const { me, reason, login } = useAuth();
  const [params] = useSearchParams();
  const [form, setForm] = useState({ login: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get('next'));

  if (me) return <Navigate to={me.user.mustChangePassword ? '/change-password' : next} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.login.trim() || !form.password) {
      setError('Введіть логін і пароль');
      return;
    }
    setBusy(true);
    try {
      await login(form.login, form.password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Сервер недоступний. Спробуйте ще раз.');
      setForm((f) => ({ ...f, password: '' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ms-narrow-ok"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px 16px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
          <Logo size={40} />
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontWeight: 700, fontSize: 22 }}>MediScan</span>
            <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
              Асистент для рентгенограм грудної клітки
            </span>
          </div>
        </div>

        <form
          onSubmit={(e) => void onSubmit(e)}
          noValidate
          className="ms-card"
          style={{ borderRadius: 14, padding: 28, display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Вхід</h1>
          {reason === 'expired' && !error && (
            <Alert color="yellow" variant="light" title="Сесію завершено">
              Через неактивність або після закінчення строку сесії. Збережену роботу не втрачено — увійдіть
              знову.
            </Alert>
          )}
          {error && (
            <Alert color="red" variant="light" role="alert">
              {error}
            </Alert>
          )}
          <TextInput
            label="Логін"
            placeholder="наприклад, radiolog1"
            size="md"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={form.login}
            onChange={(e) => setForm({ ...form, login: e.currentTarget.value })}
          />
          <PasswordInput
            label="Пароль"
            size="md"
            autoComplete="current-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.currentTarget.value })}
          />
          <Button type="submit" size="md" h={46} mt={6} loading={busy}>
            Увійти
          </Button>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12, textAlign: 'center' }}>
            Забули пароль? Зверніться до адміністратора системи.
          </span>
        </form>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            color: 'var(--ms-muted)',
            fontSize: 13,
            textAlign: 'center',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--ms-ok)' }} />
            Локальний сервер лікарні · працює без інтернету
          </span>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>{DISCLAIMER}</span>
        </div>
      </div>
    </div>
  );
}
