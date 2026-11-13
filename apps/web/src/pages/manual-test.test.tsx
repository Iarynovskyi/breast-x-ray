/**
 * Виправлення після ручного тестування на macOS (13.11.2026): «Не згоден» і висновок, лічильники з пошуком,
 * доступні назви кнопок станів, сигнал про критичний першочерговий знімок.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';

import type { StudyDetail } from '../api/types';
import { CriticalAlerts } from '../components/CriticalAlerts';
import { Layout } from '../components/Layout';
import { alertsEnabled, pushCriticalAlert, resetAlertsForTest, setAlertsEnabled } from '../lib/alerts';
import { rejectedMentioned } from '../lib/conclusion';
import { detail, item, me, predictions, review, summary } from '../test/fixtures';
import { mockFetch, renderUi } from '../test/render';
import { StudyPage } from './StudyPage';
import { WorklistPage } from './WorklistPage';

afterEach(() => {
  vi.unstubAllGlobals();
  resetAlertsForTest(false);
});

function renderStudy(d: StudyDetail) {
  mockFetch({
    [`/api/studies/${d.id}`]: d,
    [`POST /api/studies/${d.id}/lock`]: d.review,
    [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
    [`/api/studies/${d.id}/review`]: d.review,
  });
  return renderUi(
    <Routes>
      <Route path="/studies/:id" element={<StudyPage />} />
    </Routes>,
    { route: `/studies/${d.id}` },
  );
}

// id станів як у фікстурах: Pneumothorax 12, Pleural Effusion 9, Edema 3
describe('«Не згоден» і висновок лікаря', () => {
  const preds = predictions({ 'Pleural Effusion': 0.9, Edema: 0.7, Pneumothorax: 0.1 });
  const verdicts = new Map([
    [9, { verdict: 'disagree' }],
    [3, { verdict: 'agree' }],
    [12, { verdict: 'disagree' }],
  ]);

  it('згадка відхиленого стану — з відмінками, лише для «можливо» / «ймовірно»', () => {
    expect(
      rejectedMentioned('Ймовірні ознаки: плевральний випіт, набряк легень.', verdicts, preds).map(
        (p) => p.name_en,
      ),
    ).toEqual(['Pleural Effusion']);
    expect(rejectedMentioned('Ознаки плеврального випоту справа.', verdicts, preds)).toHaveLength(1);
    // пневмоторакс «малоймовірно» (0.1): «Не згоден» означає «є», а не «прибрати з висновку»
    expect(rejectedMentioned('Пневмоторакс справа.', verdicts, preds)).toHaveLength(0);
    expect(rejectedMentioned('Набряк легень.', verdicts, preds)).toHaveLength(0); // «згоден»
    expect(rejectedMentioned('Без особливостей.', verdicts, preds)).toHaveLength(0);
  });

  it('текст редагували вручну і там є стан з «Не згоден» — підказка', async () => {
    const d = detail();
    const rv = review({
      conclusion: 'Ймовірні ознаки: пневмоторакс. Лікар: ателектаз справа.',
      verdicts: [{ classId: 12, className: 'Pneumothorax', verdict: 'disagree', comment: 'немає' }],
    });
    renderStudy({ ...d, review: rv });
    expect(await screen.findByTestId('rejected-in-conclusion')).toHaveTextContent(
      'Висновок містить стан, з яким ви не погодились: пневмоторакс',
    );
  });

  it('текст не редагували — чернетка з сервера (без відхиленого стану), підказки немає', async () => {
    const d = detail();
    const rv = review({
      conclusion: null,
      conclusionTemplate: 'Ймовірні ознаки: ателектаз.',
      verdicts: [{ classId: 12, className: 'Pneumothorax', verdict: 'disagree', comment: '' }],
    });
    renderStudy({ ...d, review: rv });
    expect(await screen.findByDisplayValue('Ймовірні ознаки: ателектаз.')).toBeInTheDocument();
    expect(screen.queryByTestId('rejected-in-conclusion')).not.toBeInTheDocument();
  });
});

describe('дрібне', () => {
  it('лічильники вкладок і фільтрів — з відповіді списку (з пошуком), а не загальні', async () => {
    mockFetch({
      '/api/studies': {
        items: [item()],
        total: 1,
        page: 1,
        pageSize: 50,
        counts: { main: 1, unreliable: 0, byRisk: { high: 1, mid: 0, low: 0 } },
      },
      '/api/studies/summary': summary,
    });
    renderUi(<WorklistPage live="live" />);
    expect(await screen.findByRole('tab', { name: 'Основна черга · 1' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ненадійні знімки · 0' })).toBeInTheDocument();
    const search = screen.getByRole('textbox', { name: /Пошук за номером дослідження або кодом пацієнта/ });
    expect(search).toHaveAttribute('placeholder', '№ дослідження або код пацієнта (П-0187)');
  });

  it('кнопки станів мають доступну назву: стан, рівень, ймовірність, дія', async () => {
    renderStudy(detail());
    const list = await screen.findByRole('region', { name: 'Стани' });
    expect(
      within(list).getByRole('button', { name: 'Пневмоторакс: ймовірно, 86%. Показати теплову карту' }),
    ).toBeInTheDocument();
  });
});

describe('сигнал про критичний першочерговий знімок', () => {
  it('за замовчуванням вимкнено: подія не показує плашку', () => {
    expect(alertsEnabled()).toBe(false);
    expect(pushCriticalAlert({ studyId: 's1', number: 43, critical: ['Пневмоторакс'] })).toBe(false);
  });

  it('увімкнено: плашка з посиланням на картку (без звуку в jsdom — без помилки); закривається', async () => {
    document.title = 'MediScan';
    renderUi(<CriticalAlerts />);
    act(() => {
      setAlertsEnabled(true);
      pushCriticalAlert({ studyId: 's1', number: 43, critical: ['Пневмоторакс', 'Плевральний випіт'] });
    });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Новий першочерговий знімок №0043');
    expect(alert).toHaveTextContent('Критичний стан «ймовірно»: пневмоторакс, плевральний випіт');
    expect(within(alert).getByRole('link', { name: 'Відкрити картку' })).toHaveAttribute(
      'href',
      '/studies/s1',
    );
    expect(document.title).toBe('(!) MediScan');
    await userEvent.click(screen.getByRole('button', { name: 'Закрити сигнал про №0043' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(document.title).toBe('MediScan');
  });

  it('перемикач у меню — лише лікарю; запам’ятовується', async () => {
    mockFetch({ '/api/studies/summary': summary });
    renderUi(
      <Layout live="live">
        <div />
      </Layout>,
    );
    const sw = await screen.findByRole('switch', { name: 'Сигнал: критичний першочерговий' });
    await userEvent.click(sw);
    expect(alertsEnabled()).toBe(true);
    expect(localStorage.getItem('mediscan.criticalAlerts')).toBe('on');

    mockFetch(
      { '/api/studies/summary': summary },
      { me: me({ roles: ['technician'], rolesUk: ['лаборант'] }) },
    );
    renderUi(
      <Layout live="live">
        <div />
      </Layout>,
      { me: me({ roles: ['technician'], rolesUk: ['лаборант'] }) },
    );
    await screen.findAllByTestId('current-user');
    // лаборант: перемикача немає (лишився лише той, що в першому рендері лікаря)
    expect(screen.getAllByRole('switch', { name: 'Сигнал: критичний першочерговий' })).toHaveLength(1);
  });
});
