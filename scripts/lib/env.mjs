import { readFileSync } from 'node:fs';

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

/** Вхід у MediScan: { cookie, csrf, logout() }. */
export async function login(base, user, password) {
  const r = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: user, password }),
  });
  if (!r.ok) throw new Error(`вхід ${user}: HTTP ${r.status}`);
  const cookie = r.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const { csrfToken } = await r.json();
  return {
    cookie,
    get: async (path) => {
      const res = await fetch(`${base}${path}`, { headers: { Cookie: cookie } });
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      return res.json();
    },
    logout: () =>
      fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken },
      }),
  };
}
