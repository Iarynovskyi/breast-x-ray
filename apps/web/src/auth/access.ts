import type { Role } from '../api/types';

/**
 * Хто бачить які сторінки — єдине місце для маршрутів (App.tsx) і для переходу після входу (?next=).
 * Сторінки без запису — для будь-якого користувача, що увійшов (робочий список, «Про систему»).
 */
export const PAGE_ROLES = {
  study: ['doctor'],
  upload: ['technician', 'doctor'],
  mobile: ['technician', 'doctor'],
  stats: ['doctor', 'admin'],
  admin: ['admin'],
} as const satisfies Record<string, readonly Role[]>;

const RULES: [RegExp, readonly Role[]][] = [
  [/^\/studies\//, PAGE_ROLES.study],
  [/^\/uploads?(\/|$)/, PAGE_ROLES.upload],
  [/^\/m(\/|$)/, PAGE_ROLES.mobile],
  [/^\/stats(\/|$)/, PAGE_ROLES.stats],
  [/^\/admin(\/|$)/, PAGE_ROLES.admin],
];

/** Чи відкриється шлях (без query) для цих ролей. */
export function canOpen(path: string, roles: readonly Role[]): boolean {
  const p = path.split(/[?#]/)[0];
  const rule = RULES.find(([re]) => re.test(p));
  return !rule || rule[1].some((r) => roles.includes(r));
}

/** Домашня сторінка: лікар — робочий список, лаборант — завантаження, адміністратор — адміністрування. */
export function homeFor(roles: readonly Role[]): string {
  if (roles.includes('doctor')) return '/';
  if (roles.includes('technician')) return '/upload';
  if (roles.includes('admin')) return '/admin';
  return '/';
}

/** Лише внутрішній шлях застосунку (не зовнішня адреса і не сама сторінка входу). */
export function safeNext(next: string | null): string | null {
  // «//host» і «/\host» браузер трактує як іншу адресу
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  if (next === '/login' || next.startsWith('/login?') || next.startsWith('/login/')) return null;
  return next;
}

/** Куди після входу: ?next=, якщо його можна відкрити з цими ролями, інакше — домашня сторінка ролі. */
export function afterLogin(next: string | null, roles: readonly Role[]): string {
  const n = safeNext(next);
  return n && canOpen(n, roles) ? n : homeFor(roles);
}
