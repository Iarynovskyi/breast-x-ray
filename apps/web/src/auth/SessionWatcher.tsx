import { Button, Group, Modal, Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';

import { send } from '../api/client';
import type { Me } from '../api/types';
import { useAuth } from './AuthProvider';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'mousemove', 'touchstart'] as const;

export function deadlineOf(me: Me): { at: number; kind: 'idle' | 'absolute' } {
  const idle = Date.parse(me.session.idleExpiresAt);
  const abs = Date.parse(me.session.absoluteExpiresAt);
  return abs <= idle ? { at: abs, kind: 'absolute' } : { at: idle, kind: 'idle' };
}

export function mmss(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Тайм-аут сесії на спільних робочих станціях:
 *  - рух миші, клавіатура, прокрутка — активність: не частіше ніж раз на хвилину (або чверть тайм-ауту) фронт
 *    надсилає heartbeat, і сервер продовжує сесію. Фонові оновлення списку сесію не продовжують;
 *  - за warnSec (2 хв) до завершення — попередження з відліком; рецензія вже збережена автоматично;
 *  - строк минув — сервер відповідає 401, і AuthProvider переводить на сторінку входу.
 */
export function SessionWatcher() {
  const { me, setMe, refresh, logout } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  const lastBeat = useRef(0);
  const checking = useRef(false);

  const deadline = me ? deadlineOf(me) : null;
  const warnMs = me ? Math.min(me.session.warnSec * 1000, (me.session.idleTimeoutSec * 1000) / 2) : 0;
  const remaining = deadline ? deadline.at - now : Infinity;
  const warning = Boolean(me) && remaining <= warnMs;

  // активність користувача -> heartbeat (з обмеженням частоти)
  useEffect(() => {
    if (!me) return;
    const interval = Math.min(60_000, (me.session.idleTimeoutSec * 1000) / 4);
    const onActivity = () => {
      const t = Date.now();
      if (t - lastBeat.current < interval) return;
      lastBeat.current = t;
      send<Me>('POST', '/api/auth/heartbeat')
        .then(setMe)
        .catch(() => {
          /* 401 обробить AuthProvider */
        });
    };
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, onActivity, { passive: true });
    return () => {
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, onActivity);
    };
  }, [me, setMe]);

  // годинник: перед попередженням і на строку — перепитати сервер (сесію могла продовжити інша вкладка чи OHIF)
  useEffect(() => {
    if (!deadline) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      const left = deadline.at - t;
      if ((left <= warnMs + 1000 || left <= 0) && !checking.current) {
        checking.current = true;
        void refresh().finally(() => {
          checking.current = false;
        });
      }
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- перезапуск лише при зміні строку
  }, [deadline?.at, warnMs, refresh]);

  if (!me || !deadline) return null;
  return (
    <Modal
      opened={warning}
      onClose={() => undefined}
      withCloseButton={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      centered
      title="Сесія скоро завершиться"
    >
      <Text size="sm" mb="xs">
        {deadline.kind === 'idle'
          ? 'Ви давно нічого не робили, а робоча станція спільна. '
          : 'Сесія триває максимально дозволений час (12 год). '}
        Вихід через <b data-testid="session-countdown">{mmss(remaining)}</b>.
      </Text>
      <Text size="sm" c="dimmed" mb="md">
        Оцінки й висновок зберігаються автоматично — після повторного входу робота продовжиться з того самого
        місця.
      </Text>
      <Group justify="flex-end">
        <Button variant="default" onClick={() => void logout()}>
          Вийти
        </Button>
        {deadline.kind === 'idle' && (
          <Button
            onClick={() => {
              lastBeat.current = Date.now();
              void send<Me>('POST', '/api/auth/heartbeat').then(setMe);
            }}
          >
            Продовжити роботу
          </Button>
        )}
      </Group>
    </Modal>
  );
}
