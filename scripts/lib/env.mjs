import { readFileSync } from 'node:fs';

import { request } from './http.mjs';

/** KEY=value з .env-файлу (коментарі й порожні рядки пропускаються). */
export function parseEnv(file) {
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+#.*$/, ''))
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
}

/**
 * Вхід у MediScan через web: { cookie, get(path), logout() }. target — з webTarget() (scripts/lib/http.mjs):
 * по HTTPS довіряє лише сертифікату цього сервера і кореню mkcert.
 */
export async function login(target, user, password) {
  const r = await request(target, '/api/auth/login', { method: 'POST', body: { login: user, password } });
  if (!r.ok) throw new Error(`вхід ${user}: HTTP ${r.status}`);
  const cookie = r.setCookies.map((c) => c.split(';')[0]).join('; ');
  const { csrfToken } = await r.json();
  return {
    cookie,
    get: async (path) => {
      const res = await request(target, path, { headers: { Cookie: cookie } });
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      return res.json();
    },
    logout: () =>
      request(target, '/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken },
      }).catch(() => null),
  };
}
