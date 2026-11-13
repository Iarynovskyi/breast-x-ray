import type { Role } from '../src/auth/roles';

export interface RouteCase {
  method: 'get' | 'post' | 'put' | 'delete';
  path: string;
  /** Без входу (лише вхід і короткий стан). */
  public?: boolean;
  /** Потрібна будь-яка з ролей; не задано — будь-який користувач, що увійшов. */
  roles?: Role[];
  body?: object;
}

/** id неіснуючого дослідження: для дозволеної ролі — 404 (guard пройдено), для інших — 403. */
const STUDY = '00000000-0000-4000-8000-000000000000';

/**
 * Усі маршрути API і хто має до них доступ. Новий маршрут — новий рядок тут (тест ролей перевіряє кожен рядок для
 * анонімного користувача, лікаря, лаборанта, адміністратора і адміністратора-лікаря). SSE /api/events — окремим
 * тестом (потік не закінчується).
 */
export const ROUTES: RouteCase[] = [
  { method: 'get', path: '/api/health', public: true },
  { method: 'get', path: '/api/health/details' },
  { method: 'get', path: '/api/auth/me' },
  { method: 'post', path: '/api/auth/heartbeat' },
  { method: 'get', path: '/api/studies' },
  { method: 'get', path: '/api/studies/summary' },
  { method: 'get', path: `/api/studies/${STUDY}`, roles: ['doctor'] },
  { method: 'get', path: `/api/studies/${STUDY}/image`, roles: ['doctor'] },
  { method: 'get', path: `/api/studies/${STUDY}/heatmap?class=0`, roles: ['doctor'] },
  { method: 'get', path: `/api/studies/${STUDY}/ohif-url`, roles: ['doctor'] },
  { method: 'get', path: `/api/studies/${STUDY}/report.pdf`, roles: ['doctor'] },
  { method: 'get', path: `/api/studies/${STUDY}/review`, roles: ['doctor'] },
  { method: 'put', path: `/api/studies/${STUDY}/review`, roles: ['doctor'], body: { conclusion: 'x' } },
  { method: 'post', path: `/api/studies/${STUDY}/lock`, roles: ['doctor'], body: { mode: 'open' } },
  { method: 'delete', path: `/api/studies/${STUDY}/lock`, roles: ['doctor'] },
  { method: 'post', path: `/api/studies/${STUDY}/review/confirm`, roles: ['doctor'], body: {} },
  {
    method: 'post',
    path: `/api/studies/${STUDY}/review/unconfirm`,
    roles: ['doctor'],
    body: { reason: 'перевірка ролей' },
  },
  // фаза 3: ручне завантаження (лаборант і лікар)
  { method: 'get', path: '/api/uploads/config', roles: ['technician', 'doctor'] },
  { method: 'get', path: '/api/patients?search=1', roles: ['technician', 'doctor'] },
  { method: 'get', path: '/api/uploads', roles: ['technician', 'doctor'] },
  { method: 'post', path: '/api/uploads', roles: ['technician', 'doctor'], body: {} },
  { method: 'get', path: `/api/uploads/${STUDY}`, roles: ['technician', 'doctor'] },
  { method: 'get', path: `/api/uploads/${STUDY}/image`, roles: ['technician', 'doctor'] },
  // фаза 4: статистика (лікар і адміністратор), CSV і адміністрування (адміністратор)
  { method: 'get', path: '/api/stats?from=2026-11-01&to=2026-11-02', roles: ['doctor', 'admin'] },
  { method: 'get', path: '/api/stats/verdicts.csv?from=2026-11-01&to=2026-11-02', roles: ['admin'] },
  { method: 'get', path: '/api/about' },
  { method: 'get', path: '/api/admin/model', roles: ['admin'] },
  { method: 'get', path: '/api/admin/settings', roles: ['admin'] },
  { method: 'put', path: '/api/admin/settings', roles: ['admin'], body: { triageTarget: '0.95' } },
  { method: 'get', path: '/api/admin/connections', roles: ['admin'] },
  { method: 'put', path: '/api/users/:user/roles', roles: ['admin'], body: { roles: ['technician'] } },
  { method: 'get', path: '/api/audit.csv', roles: ['admin'] },
  { method: 'get', path: '/api/users', roles: ['admin'] },
  { method: 'post', path: '/api/users', roles: ['admin'], body: { login: 'rt-new', roles: ['doctor'] } },
  { method: 'post', path: '/api/users/:user/reset-password', roles: ['admin'] },
  { method: 'post', path: '/api/users/:user/enable', roles: ['admin'] },
  { method: 'post', path: '/api/users/:user/disable', roles: ['admin'] },
  { method: 'get', path: '/api/audit', roles: ['admin'] },
  // виправлення після ручної перевірки: перевірка на мітках NIH (демо)
  { method: 'get', path: '/api/demo/nih-check', roles: ['doctor', 'admin'] },
];
