import { Alert, Button, PasswordInput } from '@mantine/core';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';
import { Logo } from '../components/Logo';

export const PASSWORD_MIN = 10;

/** Перевірка на клієнті (сервер перевіряє те саме і більше). */
export function newPasswordProblem(next: string, repeat: string, login: string): string | null {
  if (next.length < PASSWORD_MIN) return `Пароль має містити щонайменше ${PASSWORD_MIN} символів`;
  if (next.trim().toLowerCase() === login.toLowerCase()) return 'Пароль не може збігатися з логіном';
  if (next !== repeat) return 'Паролі не збігаються';
  return null;
}

export function ChangePasswordPage() {
  const { me, changePassword, logout } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ current: '', next: '', repeat: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const forced = Boolean(me?.user.mustChangePassword);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordProblem(form.next, form.repeat, me?.user.login ?? '');
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassword(form.current, form.next);
      navigate('/', { replace: true, state: { passwordChanged: true } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не вдалося змінити пароль');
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
      <div style={{ width: '100%', maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'center' }}>
          <Logo size={34} />
          <span style={{ fontWeight: 700, fontSize: 20 }}>MediScan</span>
        </div>
        <form
          onSubmit={(e) => void onSubmit(e)}
          noValidate
          className="ms-card"
          style={{ borderRadius: 14, padding: 28, display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Зміна пароля</h1>
          <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
            Користувач <b>{me?.user.login}</b>
          </span>
          {forced && (
            <Alert color="yellow" variant="light">
              Пароль задав або скинув адміністратор. Задайте власний, щоб продовжити роботу.
            </Alert>
          )}
          {error && (
            <Alert color="red" variant="light" role="alert">
              {error}
            </Alert>
          )}
          <PasswordInput
            label={forced ? 'Тимчасовий пароль' : 'Поточний пароль'}
            autoComplete="current-password"
            value={form.current}
            onChange={(e) => setForm({ ...form, current: e.currentTarget.value })}
          />
          <PasswordInput
            label="Новий пароль"
            description={`Щонайменше ${PASSWORD_MIN} символів; зручно — фраза з кількох слів`}
            autoComplete="new-password"
            value={form.next}
            onChange={(e) => setForm({ ...form, next: e.currentTarget.value })}
          />
          <PasswordInput
            label="Повторіть новий пароль"
            autoComplete="new-password"
            value={form.repeat}
            onChange={(e) => setForm({ ...form, repeat: e.currentTarget.value })}
          />
          <Button type="submit" size="md" loading={busy} mt={4}>
            Змінити пароль
          </Button>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
            Після зміни пароля сесії на інших комп’ютерах буде закрито.
          </span>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            {forced ? <span /> : <Link to="/">← До робочого списку</Link>}
            <button
              type="button"
              onClick={() => void logout()}
              style={{
                background: 'transparent',
                border: 0,
                color: 'var(--ms-link)',
                cursor: 'pointer',
                font: 'inherit',
                padding: 0,
              }}
            >
              Вийти
            </button>
          </div>
        </form>
        <Disclaimer />
      </div>
    </div>
  );
}
