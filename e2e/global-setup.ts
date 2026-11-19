import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { request } from '@playwright/test';

import { createAccounts, ROOT } from './stack';

const NIH = process.env.E2E_NIH_DIR ?? 'D:\\diploma\\breast-x-ray-analysis\\BE\\data\\raw\\nih-cxr14';

/**
 * 1) стек живий (GET /api/health); 2) тестові лікар, другий лікар і лаборант з випадковими паролями;
 * 3) у робочому списку є хоча б 2 непереглянуті проаналізовані дослідження — інакше надіслати 3 знімки NIH
 *    симулятором (C-STORE на Orthanc, як з апарата) і дочекатися аналізу.
 */
export default async function globalSetup(): Promise<void> {
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:8080';
  const ctx = await request.newContext({
    baseURL: base,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
  });
  const health = await ctx.get('/api/health').catch(() => null);
  if (!health?.ok()) throw new Error(`MediScan недоступний за ${base}: docker compose up -d`);

  const creds = createAccounts();
  const login = await ctx.post('/api/auth/login', { data: creds.doctor });
  if (!login.ok()) throw new Error(`вхід тестового лікаря: ${login.status()}`);

  const ready = async () => {
    const r = await ctx.get('/api/studies?hideReviewed=true&pageSize=100');
    const body = (await r.json()) as { items: { status: string; lock: unknown }[] };
    return body.items.filter((s) => s.status === 'done' && !s.lock).length;
  };
  if ((await ready()) < 2) {
    const py = join(
      ROOT,
      'tools',
      'simulator',
      '.venv',
      ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']),
    );
    if (!existsSync(py) || !existsSync(NIH)) {
      throw new Error('Немає досліджень для тестів і не знайдено симулятор / знімки NIH (E2E_NIH_DIR)');
    }
    execFileSync(py, ['-m', 'simulator', 'send', '--source', NIH, '--count', '3', '--rate', '1s'], {
      cwd: join(ROOT, 'tools', 'simulator'),
      stdio: 'inherit',
    });
    const end = Date.now() + 120_000;
    while ((await ready()) < 2) {
      if (Date.now() > end) throw new Error('Знімки симулятора не проаналізовано за 2 хв');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await ctx.dispose();
}
