import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';

import type { Me } from '../api/types';
import { AuthProvider, ME_KEY } from '../auth/AuthProvider';
import { theme } from '../theme';
import { me as meFixture } from './fixtures';

/** me — користувач, що вже увійшов (за замовчуванням лікар); null — не в системі. */
export function renderUi(
  ui: ReactElement,
  { route = '/', me, client }: { route?: string; me?: Me | null; client?: QueryClient } = {},
) {
  const qc = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(ME_KEY, me === undefined ? meFixture() : me);
  return render(
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

type Reply = { status: number; body?: unknown };
type Handler = unknown | ((body: unknown) => Reply | Promise<Reply>);

/**
 * Мок fetch. Ключ — «шлях» (будь-який метод) або «МЕТОД шлях»; значення — JSON-відповідь 200 або функція
 * (тіло запиту) -> {status, body}. /api/auth/me за замовчуванням — лікар (me: null — не в системі).
 */
export function mockFetch(routes: Record<string, Handler>, opts: { me?: Me | null } = {}) {
  const all: Record<string, Handler> = {
    '/api/auth/me':
      opts.me === null
        ? () => ({ status: 401, body: { message: 'Потрібно увійти' } })
        : (opts.me ?? meFixture()),
    'POST /api/auth/heartbeat': opts.me ?? meFixture(),
    '/api/health/details': {
      status: 'ok',
      db: { ok: true },
      redis: { ok: true },
      orthanc: { ok: true },
      inference: { ok: true },
    },
    ...routes,
  };
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const h = all[`${method} ${url.pathname}`] ?? all[url.pathname];
    if (h === undefined) return new Response(JSON.stringify({ message: 'не знайдено' }), { status: 404 });
    let status = 200;
    let body: unknown = h;
    if (typeof h === 'function') {
      const r = await (h as (b: unknown) => Reply | Promise<Reply>)(
        typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      );
      status = r.status;
      body = r.body;
    }
    if (status === 204) return new Response(null, { status });
    return new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** Виклики fetch з методом і шляхом. */
export function calls(fn: ReturnType<typeof mockFetch>, method: string, path: string) {
  return fn.mock.calls.filter(([u, init]) => {
    const url = new URL(String(u), 'http://localhost');
    return (
      url.pathname === path && ((init as RequestInit | undefined)?.method ?? 'GET').toUpperCase() === method
    );
  });
}
