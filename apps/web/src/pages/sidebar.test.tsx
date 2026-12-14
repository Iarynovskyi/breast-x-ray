import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';

import type { Health } from '../api/types';
import { Layout } from '../components/Layout';
import { systemLevel } from '../components/SidebarFooter';
import i18n from '../i18n';
import { detail, me, summary } from '../test/fixtures';
import { mockFetch, renderUi } from '../test/render';
import { StudyPage } from './StudyPage';

const OK: Health = {
  status: 'ok',
  db: { ok: true },
  redis: { ok: true },
  orthanc: { ok: true, aet: 'MEDISCAN', dicomPort: 4242 },
  inference: { ok: true },
};
const MODEL_DOWN: Health = { ...OK, status: 'degraded', inference: { ok: false, error: 'down' } };

function renderLayout(health: Health, live: 'live' | 'reconnecting' = 'live', lang: 'uk' | 'en' = 'uk') {
  mockFetch({ '/api/studies/summary': summary, '/api/health/details': health }, { me: me({ locale: lang }) });
  return renderUi(
    <Layout live={live}>
      <div>сторінка</div>
    </Layout>,
    { me: me({ locale: lang }) },
  );
}

describe('стан системи: один рядок-індикатор', () => {
  it('рівні: усе працює / перепідключення / збій', () => {
    expect(systemLevel(OK, 'live')).toBe('ok');
    expect(systemLevel(OK, 'reconnecting')).toBe('warn');
    expect(systemLevel(MODEL_DOWN, 'live')).toBe('down');
    expect(systemLevel({ ...OK, orthanc: { ok: false } }, 'live')).toBe('down');
    expect(systemLevel(undefined, 'live')).toBe('unknown');
  });

  it('зелена крапка «Усе працює», подробиці: у спливаючому вікні; банера немає', async () => {
    await i18n.changeLanguage('uk');
    renderLayout(OK);
    const row = await screen.findByTestId('system-status');
    await vi.waitFor(() => expect(row).toHaveAttribute('data-level', 'ok'));
    expect(row).toHaveTextContent('Усе працює');
    await userEvent.hover(row);
    const details = await screen.findByTestId('system-status-details');
    expect(details).toHaveTextContent('DICOM-вузол MEDISCAN:4242');
    expect(details).toHaveTextContent('Модель: CPU, готова');
    expect(details).toHaveTextContent('Оновлення наживо');
    expect(screen.queryByTestId('model-down-banner')).not.toBeInTheDocument();
  });

  it('жовта: оновлення наживо перепідключається', async () => {
    await i18n.changeLanguage('uk');
    renderLayout(OK, 'reconnecting');
    const row = await screen.findByTestId('system-status');
    await vi.waitFor(() => expect(row).toHaveAttribute('data-level', 'warn'));
    expect(row).toHaveTextContent('Оновлення наживо перепідключається');
  });

  it.each([
    ['uk', 'Модель недоступна', 'Сервіс моделі недоступний, аналіз нових знімків призупинено'],
    ['en', 'Model unavailable', 'Model service unavailable, analysis of new images is paused'],
  ] as const)('червона: модель недоступна: рядок і банер угорі сторінки (%s)', async (lang, row, banner) => {
    await i18n.changeLanguage(lang);
    renderLayout(MODEL_DOWN, 'live', lang);
    const status = await screen.findByTestId('system-status');
    await vi.waitFor(() => expect(status).toHaveAttribute('data-level', 'down'));
    expect(status).toHaveTextContent(row);
    expect(await screen.findByTestId('model-down-banner')).toHaveTextContent(banner);
    expect(screen.getByTestId('model-down-banner')).toHaveAttribute('role', 'alert');
  });
});

describe('меню користувача', () => {
  it('один рядок «аватар + логін»; меню з роллю, мовою, темою, сигналом, паролем і виходом', async () => {
    await i18n.changeLanguage('uk');
    renderLayout(OK);
    const btn = await screen.findByTestId('user-menu-button');
    expect(btn).toHaveTextContent('RAradiolog1');
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(btn);
    const menu = await screen.findByTestId('user-menu');
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByTestId('user-roles')).toHaveTextContent('лікар');
    expect(within(menu).getByTestId('language-switch')).toBeInTheDocument();
    expect(within(menu).getByTestId('theme-switch')).toHaveTextContent('ТемнаСвітла');
    expect(within(menu).getByRole('switch', { name: 'Сигнал критичних випадків' })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Змінити пароль' })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Вийти' })).toBeInTheDocument();
  });
});

describe('картка без сервісу моделі', () => {
  it('знімок відкривається; теплова карта й аналіз: пояснення замість помилки', async () => {
    await i18n.changeLanguage('uk');
    const d = { ...detail(), status: 'analyzing' as const };
    mockFetch({
      [`/api/studies/${d.id}`]: d,
      [`POST /api/studies/${d.id}/lock`]: d.review,
      [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
      '/api/health/details': MODEL_DOWN,
    });
    renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}` },
    );
    expect(await screen.findByTestId('heatmap-unavailable')).toHaveTextContent(
      'Сервіс моделі недоступний, теплова карта тимчасово недоступна',
    );
    expect(screen.getByTestId('triage-waiting')).toHaveTextContent(
      'Сервіс моделі недоступний, аналіз почнеться, щойно він запрацює',
    );
    expect(screen.getByRole('img', { name: /Знімок/ }).querySelector('img')).toHaveAttribute(
      'src',
      `/api/studies/${d.id}/image`,
    );
  });
});
