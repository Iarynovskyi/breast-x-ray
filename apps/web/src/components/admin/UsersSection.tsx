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

import { ApiError, send, useAdminUsers } from '../../api/client';
import type { AdminUser, Role } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { dateTimeLabel } from '../../lib/format';
import { tone } from '../badges';

const ROLE_UK: Record<Role, string> = { doctor: 'Лікар', technician: 'Лаборант', admin: 'Адміністратор' };
const ROLES: Role[] = ['doctor', 'technician', 'admin'];

function RolesPicker({ value, onChange }: { value: Role[]; onChange: (r: Role[]) => void }) {
  return (
    <Checkbox.Group label="Ролі" value={value} onChange={(v) => onChange(v as Role[])}>
      <Group mt={6}>
        {ROLES.map((r) => (
          <Checkbox key={r} value={r} label={ROLE_UK[r]} />
        ))}
      </Group>
    </Checkbox.Group>
  );
}

/** Тимчасовий пароль показується один раз: після закриття вікна його ніде не видно. */
function PasswordOnce({
  login,
  password,
  onClose,
}: {
  login: string;
  password: string;
  onClose: () => void;
}) {
  return (
    <Modal opened onClose={onClose} title="Тимчасовий пароль" centered>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span>
          Пароль для <b>{login}</b>. Передайте його особисто; при першому вході система попросить змінити
          пароль.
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
          Після закриття вікна пароль більше не показується. Якщо загубиться — скиньте його ще раз.
        </Alert>
        <Group justify="flex-end">
          <CopyButton value={password}>
            {({ copied, copy }) => (
              <Button variant="default" onClick={copy}>
                {copied ? 'Скопійовано' : 'Копіювати'}
              </Button>
            )}
          </CopyButton>
          <Button onClick={onClose}>Готово</Button>
        </Group>
      </div>
    </Modal>
  );
}

function statusOf(u: AdminUser): { label: string; tone: 'neutral' | 'high' | 'mid' | 'low' } {
  if (!u.isActive) return { label: 'вимкнено', tone: 'neutral' };
  if (u.lockedUntil) return { label: 'заблоковано', tone: 'high' };
  if (u.mustChangePassword) return { label: 'зміна пароля', tone: 'mid' };
  return { label: 'активний', tone: 'low' };
}

/**
 * Користувачі: список, створення з тимчасовим паролем (показується один раз), скидання пароля, вимкнення /
 * увімкнення, зміна ролей. Останнього активного адміністратора сервер не дасть вимкнути чи позбавити ролі.
 */
export function UsersSection() {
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
      setError(e instanceof ApiError ? e.message : 'Сервер недоступний. Спробуйте ще раз.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Користувачі" className="ms-admin-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Користувачі</h2>
        <Button size="xs" onClick={() => setCreating({ login: '', roles: ['doctor'] })}>
          Додати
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
                <Table.Th>Логін</Table.Th>
                <Table.Th>Ролі</Table.Th>
                <Table.Th>Стан</Table.Th>
                <Table.Th>Останній вхід</Table.Th>
                <Table.Th>
                  <span className="ms-visually-hidden">Дії</span>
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
                        <span style={{ color: 'var(--ms-muted)', fontWeight: 400 }}> (ви)</span>
                      )}
                    </Table.Td>
                    <Table.Td>{u.rolesUk.join(', ')}</Table.Td>
                    <Table.Td>
                      <span className="ms-status" style={{ ...tone(st.tone), whiteSpace: 'nowrap' }}>
                        {st.label}
                      </span>
                    </Table.Td>
                    <Table.Td style={{ color: 'var(--ms-muted)' }}>
                      {u.lastLoginAt ? dateTimeLabel(u.lastLoginAt) : '—'}
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      <Menu position="bottom-end">
                        <Menu.Target>
                          <Button size="xs" variant="subtle" aria-label={`Дії: ${u.login}`}>
                            Дії ▾
                          </Button>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item onClick={() => setEditing({ user: u, roles: u.roles })}>
                            Змінити ролі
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
                            Скинути пароль
                          </Menu.Item>
                          {u.isActive ? (
                            <Menu.Item
                              color="red"
                              disabled={u.id === me?.user.id}
                              onClick={() => void act(() => send('POST', `/api/users/${u.id}/disable`))}
                            >
                              Вимкнути
                            </Menu.Item>
                          ) : (
                            <Menu.Item
                              onClick={() => void act(() => send('POST', `/api/users/${u.id}/enable`))}
                            >
                              Увімкнути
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

      <Modal opened={Boolean(creating)} onClose={() => setCreating(null)} title="Новий користувач" centered>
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
              label="Логін"
              description="Латинські малі літери, цифри, «.», «-», «_»; 3–32 символи"
              value={creating.login}
              onChange={(e) => setCreating({ ...creating, login: e.currentTarget.value })}
              required
              data-autofocus
            />
            <RolesPicker value={creating.roles} onChange={(roles) => setCreating({ ...creating, roles })} />
            <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
              Пароль згенерується тимчасовий і покажеться один раз; при першому вході його треба змінити.
            </span>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setCreating(null)}>
                Скасувати
              </Button>
              <Button
                type="submit"
                loading={busy}
                disabled={!creating.login.trim() || !creating.roles.length}
              >
                Створити
              </Button>
            </Group>
          </form>
        )}
      </Modal>

      <Modal
        opened={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Ролі: ${editing?.user.login ?? ''}`}
        centered
      >
        {editing && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <RolesPicker value={editing.roles} onChange={(roles) => setEditing({ ...editing, roles })} />
            <span style={{ color: 'var(--ms-muted)', fontSize: 13 }}>
              Після зміни відкриті сесії користувача закриваються — нові права діють з наступного входу.
              {editing.user.id === me?.user.id && ' Це ваш обліковий запис: вас буде виведено із системи.'}
            </span>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                Скасувати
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
                Зберегти
              </Button>
            </Group>
          </div>
        )}
      </Modal>
      {secret && <PasswordOnce {...secret} onClose={() => setSecret(null)} />}
    </section>
  );
}
