import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login } from './helpers';

/**
 * Скріншоти звіту виправлень після ручної перевірки (docs/reports/img/fixes_*.png): картка з позначкою «низька
 * точність» і панеллю «Мітки NIH (демо)» (потрібні DEMO_SHOW_TRUTH=true і знімки симулятора — pnpm demo),
 * «Про систему» з правилом рівнів. Дані — NIH.
 *   pnpm --filter @mediscan/e2e shots:fixes
 */
const IMG = join(ROOT, 'docs', 'reports', 'img');

interface CheckStudy {
  numberLabel: string;
  analyzed: boolean;
  counts?: { hit: number; false_alarm: number };
}
interface Pred {
  probability: number;
  low_accuracy?: boolean;
}

test('картка: «низька точність» і «Мітки NIH (демо)»; «Про систему»', async ({ browser }) => {
  const creds = credentials();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
    colorScheme: 'dark',
    locale: 'uk-UA',
    timezoneId: 'Europe/Kyiv',
  });
  const page = await ctx.newPage();
  await login(page, creds.doctor);
  const check = (await (await page.request.get('/api/demo/nih-check')).json()) as { studies: CheckStudy[] };
  test.skip(!check.studies?.length, 'немає знімків симулятора з мітками NIH (pnpm demo)');
  // дослідження з влучанням, хибною тривогою і станом «низька точність» серед перших 4 у списку
  let target: string | null = null;
  for (const s of check.studies.filter((x) => x.analyzed && x.counts?.hit && x.counts.false_alarm)) {
    const list = await (
      await page.request.get(`/api/studies?search=${encodeURIComponent(s.numberLabel)}`)
    ).json();
    const id = list.items[0]?.id as string | undefined;
    if (!id) continue;
    const d = await (await page.request.get(`/api/studies/${id}`)).json();
    const top = (d.analysis.predictions as Pred[]).sort((a, b) => b.probability - a.probability).slice(0, 4);
    if (d.demoTruth && top.some((p) => p.low_accuracy)) {
      target = id;
      break;
    }
  }
  test.skip(!target, 'немає відповідного дослідження (DEMO_SHOW_TRUTH=true?)');
  await page.goto(`/studies/${target}`);
  await expect(page.getByTestId('low-accuracy').first()).toBeVisible();
  const panel = page.getByRole('region', { name: 'Мітки NIH (демо)' });
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(IMG, 'fixes_study_low_accuracy.png') });
  await panel.screenshot({ path: join(IMG, 'fixes_nih_truth_panel.png') });
  await page.goto('/about');
  await expect(page.getByTestId('about-level-rule')).toBeVisible();
  await page
    .getByRole('region', { name: 'Обмеження' })
    .screenshot({ path: join(IMG, 'fixes_about_rule.png') });
  await ctx.close();
});
