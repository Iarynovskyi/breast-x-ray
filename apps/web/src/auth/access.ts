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

/** Вузький екран (телефон): < 768 px. */
export const NARROW_QUERY = '(max-width: 767px)';

export function isNarrowScreen(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_QUERY).matches
    : false;
}

/**
 * Домашня сторінка: лікар — робочий список, лаборант — завантаження (на телефоні — /m), адміністратор —
 * адміністрування.
 */
export function homeFor(roles: readonly Role[], narrow = false): string {
  if (roles.includes('doctor')) return '/';
  if (roles.includes('technician')) return narrow ? '/m' : '/upload';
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

/**
 * Куди після входу: ?next=, якщо його можна відкрити з цими ролями (зокрема next=/m після виходу з телефонної
 * сторінки — має перевагу над домашньою), інакше — домашня сторінка ролі.
 */
export function afterLogin(next: string | null, roles: readonly Role[], narrow = false): string {
  const n = safeNext(next);
  return n && canOpen(n, roles) ? n : homeFor(roles, narrow);
}

/**
 * Куди після «Вийти»: зі сторінки телефона (/m) — назад на неї після входу (той самий лаборант або зміна на
 * телефоні); з решти — на чисту сторінку входу, щоб наступний користувач не потрапив на сторінку попереднього.
 */
export function afterLogout(path: string): string {
  return /^\/m(\/|$)/.test(path) ? `/login?next=${encodeURIComponent('/m')}` : '/login';
}
