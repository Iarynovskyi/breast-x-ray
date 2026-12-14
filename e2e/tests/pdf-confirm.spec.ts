import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, test } from '@playwright/test';

import { credentials, ROOT } from '../stack';
import { login, openFirstNewStudy } from './helpers';

interface Unpdf {
  getDocumentProxy(data: Uint8Array): Promise<unknown>;
  extractText(pdf: unknown, opts: { mergePages: true }): Promise<{ text: string }>;
}

async function pdfText(buf: Buffer): Promise<string> {
  const mod = (await import(
    pathToFileURL(join(ROOT, 'apps', 'api', 'node_modules', 'unpdf', 'dist', 'index.mjs')).href
  )) as Unpdf;
  const pdf = await mod.getDocumentProxy(new Uint8Array(buf));
  return (await mod.extractText(pdf, { mergePages: true })).text.replace(/\s+/g, ' ');
}

test('змінити текст і одразу натиснути «Підтвердити» -> у PDF новий текст; текст моделі й теплова карта', async ({
  page,
}) => {
  const { doctor } = credentials();
  await login(page, doctor);
  const id = await openFirstNewStudy(page);
  const marker = `Новий текст висновку ${Date.now()}`;
  const conclusion = page.getByLabel('Висновок лікаря');
  await conclusion.fill(`${await conclusion.inputValue()}\n${marker}`);
  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(page.getByRole('button', { name: 'Скасувати підтвердження' })).toBeVisible();

  for (const lang of ['uk', 'en'] as const) {
    const res = await page.request.get(`/api/studies/${id}/report.pdf?lang=${lang}`);
    expect(res.status()).toBe(200);
    const text = await pdfText(await res.body());
    expect(text).toContain(marker);
    expect(text).toMatch(
      lang === 'uk'
        ? /Теплова карта: [^,]+, \d+%|теплова карта не додана/
        : /Heatmap: [^,]+, \d+%|no heatmap added/,
    );
    expect(text).toContain(lang === 'uk' ? 'Підтвердив: ' + doctor.login : 'Confirmed by: ' + doctor.login);
  }

  await page.getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await page.getByLabel('Причина').fill('e2e: pdf confirm cleanup');
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await expect(page.getByRole('button', { name: 'Підтвердити висновок' })).toBeEnabled();
});

test('PDF-звіт системи до підтвердження: без висновку лікаря, з плашкою й водяним знаком; після підтвердження 409', async ({
  page,
}) => {
  const { doctor } = credentials();
  await login(page, doctor);
  const id = await openFirstNewStudy(page);
  for (const lang of ['uk', 'en'] as const) {
    const res = await page.request.get(`/api/studies/${id}/system-report.pdf?lang=${lang}`);
    expect(res.status()).toBe(200);
    const text = await pdfText(await res.body());
    if (lang === 'uk') {
      expect(text).toContain('РЕЗУЛЬТАТ СИСТЕМИ, НЕ ПІДТВЕРДЖЕНО ЛІКАРЕМ');
      expect(text).toContain('Результат системи, не підтверджено лікарем');
      expect(text).toContain('Чернетка опису (модель, не перевірено лікарем)');
      expect(text).toMatch(/Теплова карта: [^,]+, \d+%|теплова карта не додана/);
      expect(text).not.toContain('Висновок лікаря');
      expect(text).not.toContain('Підтвердив');
    } else {
      expect(text).toContain('SYSTEM RESULT, NOT CONFIRMED BY A PHYSICIAN');
      expect(text).not.toContain('Confirmed by');
    }
    expect(text).toContain(lang === 'uk' ? 'сторінка 1 з 1' : 'page 1 of 1');
  }
  await page.getByRole('button', { name: 'Підтвердити висновок' }).click();
  await expect(page.getByRole('button', { name: 'Скасувати підтвердження' })).toBeVisible();
  expect((await page.request.get(`/api/studies/${id}/system-report.pdf`)).status()).toBe(409);

  await page.getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await page.getByLabel('Причина').fill('e2e: system pdf cleanup');
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати підтвердження' }).click();
  await expect(page.getByRole('button', { name: 'Підтвердити висновок' })).toBeEnabled();
});
