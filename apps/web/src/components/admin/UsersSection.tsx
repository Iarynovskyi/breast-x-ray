import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Checkbox,
  CopyButton,
  Group,
  Menu,
  Modal,
  Skeleton,
  Table,
  TextInput,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { errorText, send, useAdminUsers } from '../../api/client';
import type { AdminUser, Role } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { dateTimeLabel } from '../../lib/format';
import { tone } from '../badges';

const ROLES: Role[] = ['doctor', 'technician', 'admin'];

function RolesPicker({ value, onChange }: { value: Role[]; onChange: (r: Role[]) => void }) {
  const { t } = useTranslation('admin');
  return (
    <Checkbox.Group label={t('users.roles')} value={value} onChange={(v) => onChange(v as Role[])}>
      <Group mt={6}>
        {ROLES.map((r) => (
          <Checkbox key={r} value={r} label={t(`users.role.${r}`)} />
        ))}
      </Group>
    </Checkbox.Group>
  );
}

function PasswordOnce({
  login,
  password,
  onClose,
}: {
  login: string;
  password: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('admin');
  return (
    <Modal opened onClose={onClose} title={t('users.tempTitle')} centered>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span>
          {t('users.tempFor')} <b>{login}</b>. {t('users.tempText')}
        </span>
        <code
          data-testid="temp-password"
          style={{
            fontSize: 18,
            padding: '10px 12px',
            background: 'var(--ms-surface-active)',
            borderRadius: 8,
          }}
        >
          {password}
        </code>
        <Alert color="yellow" variant="light">
          {t('users.tempOnce')}
        </Alert>
        <Group justify="flex-end">
          <CopyButton value={password}>
            {({ copied, copy }) => (
              <Button variant="default" onClick={copy}>
                {copied ? t('users.copied') : t('users.copy')}
              </Button>
            )}
          </CopyButton>
          <Button onClick={onClose}>{t('users.done')}</Button>
        </Group>
      </div>
    </Modal>
  );
}

function statusOf(u: AdminUser): { key: string; tone: 'neutral' | 'high' | 'mid' | 'low' } {
  if (!u.isActive) return { key: 'disabled', tone: 'neutral' };
  if (u.lockedUntil) return { key: 'locked', tone: 'high' };
  if (u.mustChangePassword) return { key: 'mustChange', tone: 'mid' };
  return { key: 'active', tone: 'low' };
}

export function UsersSection() {
  const { t } = useTranslation('admin');
  const qc = useQueryClient();
  const { me } = useAuth();
  const { data: users, isLoading } = useAdminUsers();
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ login: string; roles: Role[] } | null>(null);
  const [editing, setEditing] = useState<{ user: AdminUser; roles: Role[] } | null>(null);
  const [secret, setSecret] = useState<{ login: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={t('users.title')} className="ms-admin-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('users.title')}</h2>
        <Button size="xs" onClick={() => setCreating({ login: '', roles: ['doctor'] })}>
          {t('users.add')}
        </Button>
      </div>
      {error && (
        <Alert
          color="red"
          variant="light"
          withCloseButton
          onClose={() => setError(null)}
          data-testid="users-error"
        >
          {error}
        </Alert>
      )}
      {isLoading ? (
        <Skeleton height={140} />
      ) : (
        <Table.ScrollContainer minWidth={520}>
          <Table verticalSpacing={6} highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('users.login')}</Table.Th>
                <Table.Th>{t('users.roles')}</Table.Th>
                <Table.Th>{t('users.state')}</Table.Th>
                <Table.Th>{t('users.lastLogin')}</Table.Th>
                <Table.Th>
                  <span className="ms-visually-hidden">{t('users.actions')}</span>
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(users ?? []).map((u) => {
                const st = statusOf(u);
                return (
                  <Table.Tr key={u.id} data-testid="user-row" data-login={u.login}>
                    <Table.Td style={{ fontWeight: 600 }}>
                      {u.login}
                      {u.id === me?.user.id && (
                        <span style={{ color: 'var(--ms-muted)', fontWeight: 400 }}>{t('users.you')}</span>
                      )}
                    </Table.Td>
                    <Table.Td>{u.roles.map((r) => t(`users.role.${r}`)).join(', ')}</Table.Td>
                    <Table.Td>
                      <span className="ms-status" style={{ ...tone(st.tone), whiteSpace: 'nowrap' }}>
                        {t(`users.status.${st.key}`)}
                      </span>
                    </Table.Td>
                    <Table.Td style={{ color: 'var(--ms-muted)' }}>
                      {u.lastLoginAt ? dateTimeLabel(u.lastLoginAt) : '-'}
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      <Menu position="bottom-end">
                        <Menu.Target>
                          <Button
                            size="xs"
                            variant="subtle"
                            aria-label={t('users.actionsFor', { login: u.login })}
                          >
                            {t('users.actions')} ▾
                          </Button>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item onClick={() => setEditing({ user: u, roles: u.roles })}>
                            {t('users.changeRoles')}
                          </Menu.Item>
                          <Menu.Item
                            onClick={() =>
                              void act(async () => {
                                const r = await send<{ temporaryPassword: string }>(
                                  'POST',
                                  `/api/users/${u.id}/reset-password`,
                                );
                                setSecret({ login: u.login, password: r.temporaryPassword });
                              })
                            }
                          >
                            {t('users.resetPassword')}
                          </Menu.Item>
                          {u.isActive ? (
                            <Menu.Item
                              color="red"
                              disabled={u.id === me?.user.id}
                              onClick={() => void act(() => send('POST', `/api/users/${u.id}/disable`))}
                            >
                              {t('users.disable')}
                            </Menu.Item>
                          ) : (
                            <Menu.Item
                              onClick={() => void act(() => send('POST', `/api/users/${u.id}/enable`))}
                            >
                              {t('users.enable')}
                            </Menu.Item>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <Modal opened={Boolean(creating)} onClose={() => setCreating(null)} title={t('users.new')} centered>
        {creating && (
          <form
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const r = await send<{ user: AdminUser; temporaryPassword: string }>(
                  'POST',
                  '/api/users',
                  creating,
                );
                setCreating(null);
                setSecret({ login: r.user.login, password: r.temporaryPassword });
              });
            }}
          >
            <TextInput
              label={t('users.login')}
              description={t('users.loginHint')}
              value={creating.login}
              onChange={(e) => setCreating({ ...creating, login: e.currentTarget.value })}
              required
              data-autofocus
            />
            <RolesPicker value={creating.roles} onChange={(roles) => setCreating({ ...creating, roles })} />
            <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>{t('users.tempNote')}</span>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setCreating(null)}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="submit"
                loading={busy}
                disabled={!creating.login.trim() || !creating.roles.length}
              >
                {t('users.create')}
              </Button>
            </Group>
          </form>
        )}
      </Modal>

      <Modal
        opened={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={t('users.rolesFor', { login: editing?.user.login ?? '' })}
        centered
      >
        {editing && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <RolesPicker value={editing.roles} onChange={(roles) => setEditing({ ...editing, roles })} />
            <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
              {t('users.rolesNote')}
              {editing.user.id === me?.user.id && t('users.rolesSelf')}
            </span>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                loading={busy}
                disabled={!editing.roles.length}
                onClick={() =>
                  void act(() =>
                    send('PUT', `/api/users/${editing.user.id}/roles`, { roles: editing.roles }),
                  ).then((ok) => ok && setEditing(null))
                }
              >
                {t('common:actions.save')}
              </Button>
            </Group>
          </div>
        )}
      </Modal>
      {secret && <PasswordOnce {...secret} onClose={() => setSecret(null)} />}
    </section>
  );
}
