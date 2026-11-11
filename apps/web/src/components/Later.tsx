import { Tooltip } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * Обгортка для елементів, які з'являться в наступних фазах: показуємо їх неактивними з підказкою,
 * щоб лікар бачив майбутній сценарій. Tooltip потребує обгортки, бо неактивна кнопка не отримує подій миші.
 */
export function Later({ phase, what, children }: { phase: 2 | 3 | 4; what?: string; children: ReactNode }) {
  return (
    <Tooltip label={`${what ? `${what} — ` : ''}у фазі ${phase}`} withArrow>
      <span style={{ display: 'inline-flex' }}>{children}</span>
    </Tooltip>
  );
}
