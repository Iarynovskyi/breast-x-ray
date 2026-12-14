import { useTranslation } from 'react-i18next';
import { Alert, Button, PasswordInput } from '@mantine/core';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { errorText } from '../api/client';
import i18n from '../i18n';
import { useAuth } from '../auth/AuthProvider';
import { Disclaimer } from '../components/Disclaimer';
import { Logo } from '../components/Logo';

export const PASSWORD_MIN = 10;

export function newPasswordProblem(next: string, repeat: string, login: string): string | null {
  if (next.length < PASSWORD_MIN)
    return i18n.t('common:errors.code.PASSWORD_TOO_SHORT', { min: PASSWORD_MIN });
  if (next.trim().toLowerCase() === login.toLowerCase())
    return i18n.t('common:errors.code.PASSWORD_EQUALS_LOGIN');
  if (next !== repeat) return i18n.t('auth:password.mismatch');
  return null;
}

export function ChangePasswordPage() {
  const { t } = useTranslation('auth');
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
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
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
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{t('password.title')}</h1>
          <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
            {t('password.user')} <b>{me?.user.login}</b>
          </span>
          {forced && (
            <Alert color="yellow" variant="light">
              {t('password.forced')}
            </Alert>
          )}
          {error && (
            <Alert color="red" variant="light" role="alert">
              {error}
            </Alert>
          )}
          <PasswordInput
            visibilityToggleButtonProps={{ 'aria-label': t('common:actions.togglePassword') }}
            label={forced ? t('password.temporary') : t('password.current')}
            autoComplete="current-password"
            value={form.current}
            onChange={(e) => setForm({ ...form, current: e.currentTarget.value })}
          />
          <PasswordInput
            visibilityToggleButtonProps={{ 'aria-label': t('common:actions.togglePassword') }}
            label={t('password.new')}
            description={t('password.newHint', { min: PASSWORD_MIN })}
            autoComplete="new-password"
            value={form.next}
            onChange={(e) => setForm({ ...form, next: e.currentTarget.value })}
          />
          <PasswordInput
            visibilityToggleButtonProps={{ 'aria-label': t('common:actions.togglePassword') }}
            label={t('password.repeat')}
            autoComplete="new-password"
            value={form.repeat}
            onChange={(e) => setForm({ ...form, repeat: e.currentTarget.value })}
          />
          <Button type="submit" size="md" loading={busy} mt={4}>
            {t('common:menu.changePassword')}
          </Button>
          <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>{t('password.otherSessions')}</span>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            {forced ? <span /> : <Link to="/">← {t('common:notFound.toWorklist')}</Link>}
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
              {t('common:actions.signOut')}
            </button>
          </div>
        </form>
        <Disclaimer />
      </div>
    </div>
  );
}
