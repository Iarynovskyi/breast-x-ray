import type { Role } from '../api/types';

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

export function canOpen(path: string, roles: readonly Role[]): boolean {
  const p = path.split(/[?#]/)[0];
  const rule = RULES.find(([re]) => re.test(p));
  return !rule || rule[1].some((r) => roles.includes(r));
}

export const NARROW_QUERY = '(max-width: 767px)';

export function isNarrowScreen(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_QUERY).matches
    : false;
}

export function homeFor(roles: readonly Role[], narrow = false): string {
  if (roles.includes('doctor')) return '/';
  if (roles.includes('technician')) return narrow ? '/m' : '/upload';
  if (roles.includes('admin')) return '/admin';
  return '/';
}

export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  if (next === '/login' || next.startsWith('/login?') || next.startsWith('/login/')) return null;
  return next;
}

export function afterLogin(next: string | null, roles: readonly Role[], narrow = false): string {
  const n = safeNext(next);
  return n && canOpen(n, roles) ? n : homeFor(roles, narrow);
}

export function afterLogout(path: string): string {
  return /^\/m(\/|$)/.test(path) ? `/login?next=${encodeURIComponent('/m')}` : '/login';
}
