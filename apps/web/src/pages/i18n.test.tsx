import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Route, Routes } from 'react-router';

import type { Prediction, StudyDetail } from '../api/types';
import { ConditionsList } from '../components/study/ConditionsList';
import { PatientField } from '../components/uploads/PatientField';
import i18n from '../i18n';
import { agoLabel, dateTimeLabel, num, patientLabel, pct } from '../lib/format';
import { detail, item, me, predictions, summary } from '../test/fixtures';
import { calls, mockFetch, renderUi } from '../test/render';
import { Layout } from '../components/Layout';
import { LoginPage } from './LoginPage';
import { StudyPage } from './StudyPage';
import { WorklistPage } from './WorklistPage';

afterEach(() => vi.unstubAllGlobals());

async function useLang(lang: 'en' | 'uk') {
  localStorage.setItem('ms-lang', lang);
  await i18n.changeLanguage(lang);
}

describe('сторінка входу: англійська за замовчуванням, перемикач до входу', () => {
  it('без збереженої мови: англійська; «УК» перемикає без перезавантаження і запам’ятовується', async () => {
    localStorage.removeItem('ms-lang');
    await i18n.changeLanguage('en');
    mockFetch({}, { me: null });
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>,
      { route: '/login', me: null },
    );
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(
      screen.getByText('Not a medical device. The physician makes the final decision.'),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');

    await userEvent.click(within(screen.getByTestId('language-switch')).getByText('UK'));
    expect(await screen.findByRole('button', { name: 'Увійти' })).toBeInTheDocument();
    expect(screen.getByText('Не є медичним виробом. Рішення приймає лікар.')).toBeInTheDocument();
    expect(localStorage.getItem('ms-lang')).toBe('uk');
    expect(document.documentElement.lang).toBe('uk');
    expect(sessionStorage.getItem('ms-lang-chosen')).toBe('uk');
  });
});

describe('після входу: мова з профілю, перемикач зберігає в профіль', () => {
  it('профіль en: список англійською; перемикач -> PATCH /api/auth/me { locale: "uk" }', async () => {
    const enMe = me({ locale: 'en' });
    const fetch = mockFetch(
      {
        '/api/studies': { items: [item()], total: 1, page: 1, pageSize: 50 },
        '/api/studies/summary': summary,
        'PATCH /api/auth/me': (b: unknown) => ({
          status: 200,
          body: me({ locale: (b as { locale: 'uk' }).locale }),
        }),
      },
      { me: enMe },
    );
    renderUi(<WorklistPage live="live" />, { me: enMe });
    expect(await screen.findByText('Pneumothorax (likely)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Priority · 1' })).toBeInTheDocument();

    await i18n.changeLanguage('uk');
    expect(await screen.findByText('Пневмоторакс (ймовірно)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Першочергово · 1' })).toBeInTheDocument();
    expect(calls(fetch, 'PATCH', '/api/auth/me')).toHaveLength(0);
  });
});

describe('перемикач у бічному меню', () => {
  it('зберігає мову в профіль (PATCH /api/auth/me) і змінює тексти без перезавантаження', async () => {
    await useLang('en');
    const enMe = me({ locale: 'en' });
    const fetch = mockFetch(
      {
        '/api/studies/summary': summary,
        'PATCH /api/auth/me': (b: unknown) => ({
          status: 200,
          body: me({ locale: (b as { locale: 'uk' }).locale }),
        }),
      },
      { me: enMe },
    );
    renderUi(
      <Layout live="live">
        <div />
      </Layout>,
      { me: enMe },
    );
    await screen.findByRole('navigation', { name: 'Main menu' });
    await userEvent.click(screen.getByTestId('user-menu-button'));
    const menu = await screen.findByTestId('user-menu');
    await userEvent.click(within(within(menu).getByTestId('language-switch')).getByText('UK'));
    await waitFor(() => expect(calls(fetch, 'PATCH', '/api/auth/me')).toHaveLength(1));
    expect(calls(fetch, 'PATCH', '/api/auth/me')[0][1]?.body).toBe('{"locale":"uk"}');
    expect(await screen.findByRole('navigation', { name: 'Головне меню' })).toBeInTheDocument();
    expect(within(screen.getByTestId('user-menu')).getByRole('button', { name: 'Вийти' })).toBeEnabled();
  });
});

describe('множина, числа й дати за мовою', () => {
  it('українська: one / few / many; англійська: one / other', async () => {
    await useLang('uk');
    const t = i18n.getFixedT('uk', 'study');
    expect(t('conditions.showAll', { count: 1 })).toBe('Показати всі 1 стан');
    expect(t('conditions.showAll', { count: 3 })).toBe('Показати всі 3 стани');
    expect(t('conditions.showAll', { count: 14 })).toBe('Показати всі 14 станів');
    const now = new Date(2026, 10, 22, 18, 40);
    expect(agoLabel(new Date(2026, 10, 22, 18, 39).toISOString(), now)).toBe('1 хв тому');
    expect(agoLabel(new Date(2026, 10, 22, 16, 30).toISOString(), now)).toBe('2 год тому');
    const en = i18n.getFixedT('en', 'study');
    expect(en('conditions.showAll', { count: 1 })).toBe('Show all 1 condition');
    expect(en('conditions.showAll', { count: 14 })).toBe('Show all 14 conditions');
  });

  it('дати й числа: uk-UA і en-GB', async () => {
    const iso = new Date(2026, 10, 22, 18, 5).toISOString();
    await useLang('uk');
    expect(dateTimeLabel(iso)).toBe('22.11.2026, 18:05');
    expect(num(0.812, 3)).toBe('0,812');
    expect(pct(0.86)).toBe('86%');
    await useLang('en');
    expect(dateTimeLabel(iso)).toBe('22/11/2026, 18:05');
    expect(num(0.812, 3)).toBe('0.812');
    expect(pct(0.86)).toBe('86%');
  });
});

describe('список: не більше трьох знахідок і «+N»', () => {
  it('три знахідки в рядку, решта: «+2»; повний текст у підказці', async () => {
    mockFetch({
      '/api/studies': {
        items: [
          item({
            findings: [
              { name_en: 'Pneumothorax', level: 'likely', probability: 0.9, critical: true },
              { name_en: 'Pleural Effusion', level: 'possible', probability: 0.4, critical: true },
              { name_en: 'Cardiomegaly', level: 'possible', probability: 0.35 },
            ],
            findingsMore: 2,
          }),
        ],
        total: 1,
        page: 1,
        pageSize: 50,
      },
      '/api/studies/summary': summary,
    });
    renderUi(<WorklistPage live="live" />);
    const cell = await screen.findByTestId('findings');
    expect(cell).toHaveTextContent(
      'Пневмоторакс (ймовірно), плевральний випіт (можливо), кардіомегалія (можливо)',
    );
    expect(within(cell).getByTestId('findings-more')).toHaveTextContent('+2');
  });
});

describe('картка: «у N× частіше, ніж зазвичай»', () => {
  function renderStudy(d: StudyDetail, user = me()) {
    mockFetch(
      {
        [`/api/studies/${d.id}`]: d,
        [`POST /api/studies/${d.id}/lock`]: d.review,
        [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
      },
      { me: user },
    );
    return renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}`, me: user },
    );
  }

  function withPossible(relative: number | null): StudyDetail {
    const d = detail();
    const preds = predictions({ Pneumothorax: 0.86, Fracture: 0.21 }).map((p) =>
      p.name_en === 'Fracture'
        ? {
            ...p,
            level: 'possible' as const,
            is_detected: true,
            affects_risk: true,
            relative,
            prevalence: relative ? 0.04 : null,
          }
        : p,
    );
    return { ...d, analysis: { ...d.analysis!, predictions: preds } };
  }

  it('з поширеністю (class_stats.json): «у 5× частіше», відсоток: у підказці', async () => {
    renderStudy(withPossible(5));
    const row = await screen.findByTestId('condition-5');
    expect(within(row).getByTestId('relative')).toHaveTextContent('у 5× частіше, ніж зазвичай');
    await userEvent.hover(within(row).getByTestId('relative'));
    expect(
      (await screen.findAllByText('Ймовірність 21%; звичайна поширеність цього стану 4% (дані навчання).'))
        .length,
    ).toBeGreaterThan(0);
  });

  it('10 і більше: «у 10×+ частіше»', async () => {
    renderStudy(withPossible(10));
    const row = await screen.findByTestId('condition-5');
    expect(within(row).getByTestId('relative')).toHaveTextContent('у 10×+ частіше, ніж зазвичай');
  });

  it('без class_stats.json: відсоток, без «частіше»', async () => {
    renderStudy(withPossible(null));
    const row = await screen.findByTestId('condition-5');
    expect(within(row).queryByTestId('relative')).not.toBeInTheDocument();
    expect(within(row).getByTestId('probability')).toHaveTextContent('21%');
  });

  it('англійською: «5× more often than usual»', async () => {
    await useLang('en');
    renderStudy(withPossible(5), me({ locale: 'en' }));
    const row = await screen.findByTestId('condition-5');
    await waitFor(() =>
      expect(within(row).getByTestId('relative')).toHaveTextContent(/^5× more often than usual/),
    );
  });
});

describe('код пацієнта: P- в англійській, П- в українській (у базі без змін)', () => {
  it('patientLabel змінює лише префікс і лише в англійській', async () => {
    await useLang('en');
    expect(patientLabel('П-0023')).toBe('P-0023');
    await useLang('uk');
    expect(patientLabel('П-0023')).toBe('П-0023');
  });

  it('список і плейсхолдер пошуку: P-0003 англійською, після перемикання: П-0003', async () => {
    await useLang('en');
    mockFetch(
      {
        '/api/studies': { items: [item()], total: 1, page: 1, pageSize: 50 },
        '/api/studies/summary': summary,
      },
      { me: me({ locale: 'en' }) },
    );
    renderUi(<WorklistPage live="live" />, { me: me({ locale: 'en' }) });
    expect(await screen.findByText('P-0003 · №0006')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Study no. or patient code (P-0187)')).toBeInTheDocument();
    await i18n.changeLanguage('uk');
    expect(await screen.findByText('П-0003 · №0006')).toBeInTheDocument();
  });

  it('заголовок картки англійською: P-0003', async () => {
    await useLang('en');
    const d = detail();
    mockFetch(
      {
        [`/api/studies/${d.id}`]: d,
        [`POST /api/studies/${d.id}/lock`]: d.review,
        [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
      },
      { me: me({ locale: 'en' }) },
    );
    renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}`, me: me({ locale: 'en' }) },
    );
    expect(await screen.findByRole('heading', { level: 1, name: /P-0003/ })).toBeInTheDocument();
  });

  it.each(['П-02', 'P-02', 'p02', '02'])(
    'автодоповнення: «%s» знаходить P-0201 англійською',
    async (typed) => {
      await useLang('en');
      const enMe = me({ locale: 'en' });
      mockFetch({ '/api/patients': [{ code: 'П-0201', studies: 2, lastStudyAt: null }] }, { me: enMe });
      function Field() {
        const [value, setValue] = useState('');
        return <PatientField label="patient" placeholder="code" value={value} onChange={setValue} />;
      }
      renderUi(<Field />, { me: enMe });
      const input = screen.getByPlaceholderText('code');
      await userEvent.type(input, typed);
      await userEvent.click(input);
      const option = await screen.findByRole('option', { name: /P-0201/, hidden: true });
      fireEvent.click(option);
      expect(input).toHaveValue('P-0201');
    },
  );
});

describe('картка: нагорі всі стани з шаблонного висновку', () => {
  const pred = (over: Partial<Prediction> & { id: number; name_en: string }): Prediction => ({
    probability: 0.3,
    threshold: 0.2,
    is_detected: true,
    level: 'possible',
    risk_level: 'possible',
    ...over,
  });
  const preds = [
    pred({ id: 0, name_en: 'Pneumothorax', level: 'likely', probability: 0.8 }),
    pred({ id: 1, name_en: 'Cardiomegaly' }),
    pred({ id: 2, name_en: 'Support Devices' }),
    pred({ id: 3, name_en: 'No Finding', is_detected: false }),
    pred({ id: 4, name_en: 'Fracture', level: 'unlikely', is_detected: false, probability: 0.1 }),
    pred({ id: 5, name_en: 'Edema', level: 'unlikely', affects_risk: true, probability: 0.15 }),
  ];

  it('«ймовірно», «можливо» і вплив на ризик: нагорі; «Без патологій» і малоймовірні під «Show all»', async () => {
    await useLang('en');
    renderUi(<ConditionsList predictions={preds} selected={null} onSelect={() => undefined} />, {
      me: me({ locale: 'en' }),
    });
    const top = screen.getAllByTestId(/^condition-/).map((el) => el.dataset.testid);
    expect(top).toEqual(['condition-0', 'condition-1', 'condition-2', 'condition-5']);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 6 conditions' }));
    expect(screen.getAllByTestId(/^condition-/)).toHaveLength(6);
  });

  it.each(['en', 'uk'] as const)(
    'ієрархія (%s): затемнення при показаному ателектазі, лише під «Показати всі»; без причини: нагорі',
    async (lang) => {
      await useLang(lang);
      const user = me({ locale: lang });
      const withCause = [
        pred({
          id: 7,
          name_en: 'Lung Opacity',
          level: 'likely',
          probability: 0.9,
          covered_by: ['Atelectasis'],
        }),
        pred({ id: 0, name_en: 'Atelectasis', probability: 0.42 }),
        pred({ id: 4, name_en: 'Enlarged Cardiomediastinum', covered_by: ['Cardiomegaly'] }),
        pred({ id: 1, name_en: 'Cardiomegaly', level: 'likely', probability: 0.7 }),
      ];
      const { unmount } = renderUi(
        <ConditionsList predictions={withCause} selected={null} onSelect={() => undefined} />,
        { me: user },
      );
      expect(screen.getAllByTestId(/^condition-/).map((el) => el.dataset.testid)).toEqual([
        'condition-1',
        'condition-0',
      ]);
      await userEvent.click(screen.getByTestId('toggle-all-conditions'));
      expect(screen.getAllByTestId(/^condition-/)).toHaveLength(4);
      unmount();

      const alone = [
        pred({ id: 7, name_en: 'Lung Opacity', level: 'likely', probability: 0.9, covered_by: [] }),
        pred({ id: 0, name_en: 'Atelectasis', level: 'unlikely', is_detected: false, probability: 0.1 }),
      ];
      renderUi(<ConditionsList predictions={alone} selected={null} onSelect={() => undefined} />, {
        me: user,
      });
      expect(screen.getAllByTestId(/^condition-/).map((el) => el.dataset.testid)).toEqual(['condition-7']);
    },
  );

  it('стан, оцінений лікарем, не ховається', async () => {
    await useLang('uk');
    renderUi(
      <ConditionsList
        predictions={preds}
        selected={null}
        onSelect={() => undefined}
        review={{
          verdicts: new Map([[4, { verdict: 'agree', comment: '' }]]),
          editable: true,
          onVerdict: () => undefined,
          onComment: () => undefined,
        }}
      />,
    );
    expect(screen.getByTestId('condition-4')).toBeInTheDocument();
    expect(screen.queryByTestId('condition-3')).not.toBeInTheDocument();
  });
});

describe('pnpm i18n:check', () => {
  it('ключі en = uk, «зашитих» текстів немає', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const out = execFileSync(process.execPath, [join(root, 'scripts', 'i18n-check.mjs')], {
      encoding: 'utf8',
    });
    expect(out).toMatch(/i18n:check: ок/);
  });
});
