import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';

import { RiskBadge } from '../components/badges';
import { ModelText } from '../components/study/Conclusion';
import { detail, item, me, summary } from '../test/fixtures';
import { mockFetch, renderUi } from '../test/render';
import { defaultClass, StudyPage } from './StudyPage';
import { findingsText, WorklistPage } from './WorklistPage';

const DISCLAIMER = 'Не є медичним виробом. Рішення приймає лікар.';

afterEach(() => vi.unstubAllGlobals());

describe('RiskBadge', () => {
  it.each([
    ['high', 'done', 'Першочергово'],
    ['mid', 'done', 'Переглянути'],
    ['low', 'done', 'Можна відкласти'],
    [null, 'analyzing', 'Аналіз…'],
    [null, 'received', 'Аналіз…'],
    ['mid', 'unreliable', 'Ненадійний знімок'],
    [null, 'failed', 'Без оцінки'],
  ] as const)('%s / %s -> %s', (risk, status, text) => {
    renderUi(<RiskBadge risk={risk} status={status} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe('findingsText', () => {
  it('знахідки з рівнями; без знахідок; в обробці; ненадійний', () => {
    expect(
      findingsText(
        item({
          findings: [
            { name_en: 'Pneumothorax', level: 'likely', probability: 0.9 },
            {
              name_en: 'Pleural Effusion',
              level: 'possible',
              probability: 0.6,
            },
          ],
        }),
      ),
    ).toBe('Пневмоторакс (ймовірно), плевральний випіт (можливо)');
    expect(findingsText(item({ findings: [], risk: 'low' }))).toBe('Без значущих знахідок');
    expect(findingsText(item({ findings: [], risk: 'mid' }))).toBe(
      'Явних знахідок немає, але норма не підтверджена',
    );
    expect(findingsText(item({ status: 'analyzing' }))).toBe('Аналіз триває…');
    expect(
      findingsText(
        item({
          status: 'unreliable',
          warnings: [
            { code: 'not_frontal', severity: 'severe', message: 'Схоже, це не фронтальна проєкція.' },
          ],
        }),
      ),
    ).toBe(
      'Схоже, це не фронтальна (PA/AP) рентгенограма грудної клітки (бічна проєкція або інше зображення): результату не показано',
    );
  });
});

describe('WorklistPage', () => {
  it('показує рядки, лічильники черг і ризиків, дисклеймер; фільтр ризику змінює запит', async () => {
    const rows = [
      item(),
      item({
        id: 'a',
        numberLabel: '№0007',
        status: 'analyzing',
        risk: null,
        triage: null,
        findings: [],
      }),
    ];
    const fetch = mockFetch({
      '/api/studies': { items: rows, total: 2, page: 1, pageSize: 50 },
      '/api/studies/summary': summary,
    });
    renderUi(<WorklistPage live="live" />);
    expect(await screen.findByText('П-0003 · №0006')).toBeInTheDocument();
    expect(screen.getByText('Аналіз триває…')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Основна черга · 3' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Ненадійні знімки · 1' })).toBeInTheDocument();
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
    const score = screen.getAllByTestId('triage-score')[0];
    expect(score).toHaveTextContent(/^бал 0,96$/);
    expect(screen.getAllByTestId('score-hint')).toHaveLength(1);
    expect(screen.getByTestId('score-hint')).toHaveAccessibleName(/1 - P\(без патологій\)/);
    expect(screen.queryByText(/^ризик 0\./)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Першочергово · 1' }));
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes('risk=high'))).toBe(true));
    await userEvent.click(screen.getByRole('tab', { name: 'Ненадійні знімки · 1' }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes('queue=unreliable'))).toBe(true),
    );
    expect(screen.getByText(/Ці знімки система не оцінювала/)).toBeInTheDocument();
  });

  it('«Сховати переглянуті» змінює запит; медіана до перегляду; ручне завантаження: посилання на /upload', async () => {
    window.localStorage.clear();
    const fetch = mockFetch({
      '/api/studies': { items: [], total: 0, page: 1, pageSize: 50 },
      '/api/studies/summary': summary,
    });
    renderUi(<WorklistPage live="live" />);
    expect(await screen.findByText(/Досліджень поки немає/)).toBeInTheDocument();
    expect(screen.getByText('Медіана до перегляду (першочергові)')).toBeInTheDocument();
    expect(await screen.findByText('7 хв')).toBeInTheDocument();
    expect(screen.getByText('Першочергово, не переглянуто')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Сховати переглянуті'));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes('hideReviewed=true'))).toBe(true),
    );
    expect(screen.getByRole('link', { name: /Завантажити вручну/ })).toHaveAttribute('href', '/upload');
  });

  it('статуси «В роботі · логін» і «Переглянуто»', async () => {
    mockFetch({
      '/api/studies': {
        items: [
          item({
            lock: { login: 'ivanenko', until: new Date().toISOString() },
          }),
          item({
            id: 'r',
            numberLabel: '№0009',
            status: 'reviewed',
            reviewed: true,
            reviewedBy: 'petrenko',
          }),
        ],
        total: 2,
        page: 1,
        pageSize: 50,
      },
      '/api/studies/summary': summary,
    });
    renderUi(<WorklistPage live="live" />);
    const locked = await screen.findByText('В роботі · ivanenko');
    expect(locked).toHaveAttribute('data-status', 'locked');
    expect(screen.getByText('Переглянуто')).toHaveAttribute('data-status', 'reviewed');
    expect(screen.getByText('petrenko')).toBeInTheDocument();
  });

  it('лаборант бачить лише статуси: без ризику, знахідок і переходу в картку', async () => {
    mockFetch(
      {
        '/api/studies': {
          items: [item({ risk: null, triage: null, findings: [] })],
          total: 1,
          page: 1,
          pageSize: 50,
        },
        '/api/studies/summary': { ...summary, byRisk: null, medianToReviewHighMin: null },
      },
      { me: me({ login: 'lab1', roles: ['technician'] }) },
    );
    renderUi(<WorklistPage live="live" />, {
      me: me({ login: 'lab1', roles: ['technician'] }),
    });
    expect(await screen.findByText('П-0003 · №0006')).toBeInTheDocument();
    expect(screen.queryByText('Ризик')).not.toBeInTheDocument();
    expect(screen.queryByText('Основні знахідки моделі')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Першочергово/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Відкрити')).not.toBeInTheDocument();
    expect(screen.getByText('Переглянуто лікарями за 24 год')).toBeInTheDocument();
    expect(screen.getByText(/Результати моделі й висновки бачать лише лікарі/)).toBeInTheDocument();
  });
});

describe('StudyPage', () => {
  function renderStudy(d = detail()) {
    mockFetch({
      [`/api/studies/${d.id}`]: d,
      [`POST /api/studies/${d.id}/lock`]: d.review,
      [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
    });
    return renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}` },
    );
  }

  it('сортування, динаміка з попередженням про проєкції, стани, дисклеймер', async () => {
    renderStudy();
    expect(await screen.findByText(/Пацієнт П-0003 · дослідження №0006 · PA/)).toBeInTheDocument();
    const triage = screen.getByRole('region', { name: 'Сортування' });
    expect(within(triage).getByText('Першочергово')).toBeInTheDocument();
    expect(within(triage).getByText(/чутливість 95%/)).toBeInTheDocument();
    const dyn = screen.getByRole('region', { name: 'Динаміка' });
    expect(within(dyn).getByRole('alert')).toHaveTextContent('Різні проєкції (AP/PA)');
    expect(within(dyn).getByText('не порівнюється')).toBeInTheDocument();
    expect(within(dyn).getByText('посилилось')).toBeInTheDocument();
    const states = screen.getByRole('region', { name: 'Стани' });
    expect(within(states).getAllByTestId(/^condition-/)).toHaveLength(3);
    await userEvent.click(within(states).getByText('Показати всі 14 станів'));
    expect(within(states).getAllByRole('button', { name: /%/ })).toHaveLength(14);
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
  });

  it('рівень: головне, відсоток дрібний і сірий з підказкою про калібровану ймовірність', async () => {
    renderStudy();
    const pcts = await screen.findAllByTestId('probability');
    expect(pcts[0]).toHaveStyle({ fontSize: '11px' });
    await userEvent.hover(pcts[0]);
    expect((await screen.findAllByText(/^Калібрована ймовірність\./)).length).toBeGreaterThan(0);
  });

  it('до підтвердження, лише PDF-звіт системи; вкладка EN підсвічує суперечливі речення', async () => {
    renderStudy();
    expect(await screen.findByRole('button', { name: 'Підтвердити висновок' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Експорт PDF' }));
    expect(await screen.findByTestId('system-pdf-label')).toHaveTextContent('Висновок не підтверджено');
    expect(screen.getByTestId('system-pdf-uk')).toHaveAttribute(
      'href',
      expect.stringMatching(/\/system-report\.pdf\?(heatmap=\d+&)?lang=uk$/),
    );
    expect(screen.getByTestId('system-pdf-en')).toHaveTextContent('PDF системи: English');
    expect(screen.queryByTestId('pdf-uk')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.getAllByRole('button', { name: /^Згоден:/ })[0]).toBeEnabled();
    await userEvent.click(screen.getByRole('tab', { name: /Текст моделі \(EN\)/ }));
    const flagged = screen.getByText('No pneumothorax.');
    expect(flagged.tagName).toBe('MARK');
    expect(screen.getByText('Small left apical pneumothorax.').tagName).not.toBe('MARK');
    expect(screen.getByText(/Підсвічено 1 речення/)).toBeInTheDocument();
  });

  it('«переглянути» без станів «можливо» / «ймовірно»: «норма не підтверджена» в блоці сортування', async () => {
    const d = detail({ risk: 'mid' });
    d.analysis!.predictions = d.analysis!.predictions.map((p) =>
      p.name_en === 'Support Devices' ? p : { ...p, probability: 0.1, level: 'unlikely', is_detected: false },
    );
    renderStudy(d);
    const triage = await screen.findByRole('region', { name: 'Сортування' });
    expect(within(triage).getByText('Явних знахідок немає, але норма не підтверджена.')).toBeInTheDocument();
  });

  it('теплова карта за замовчуванням: найімовірніша патологія (не пристрої і не «Без патологій»)', () => {
    expect(defaultClass(detail())).toBe(12);
  });

  it('теплова карта за замовчуванням, не загальна ознака, яку пояснює показана причина', () => {
    const d = detail();
    d.analysis!.predictions = d.analysis!.predictions.map((p) =>
      p.id === 12 ? { ...p, probability: 0.97, covered_by: ['Atelectasis'] } : p,
    );
    expect(defaultClass(d)).not.toBe(12);
  });

  it('лише «Без патологій»: замість теплової карти пояснення; «Без патологій» зеленим', async () => {
    const d = detail({ risk: 'low' });
    d.analysis!.predictions = d.analysis!.predictions.map((p) =>
      p.name_en === 'No Finding'
        ? { ...p, probability: 0.8, level: 'likely', is_detected: true }
        : { ...p, probability: 0.05, level: 'unlikely', is_detected: false, covered_by: [] },
    );
    expect(defaultClass(d)).toBeNull();
    renderStudy(d);
    expect(
      await screen.findByText('Знахідок з рівнем «можливо» або «ймовірно» немає, теплова карта не додана'),
    ).toBeInTheDocument();
    const row = screen.getByRole('button', { name: /^Без патологій/ });
    expect(within(row).getByText('ймовірно')).toHaveAttribute('data-tone', 'low');
    await userEvent.click(screen.getByRole('button', { name: 'Експорт PDF' }));
    expect(await screen.findByTestId('pdf-heatmap-label')).toHaveTextContent(
      'Без теплової карти: знахідок з рівнем «можливо» або «ймовірно» немає',
    );
  });

  it('помилка 404: зрозуміле повідомлення', async () => {
    mockFetch({});
    renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: '/studies/00000000-0000-4000-8000-000000000000' },
    );
    expect(await screen.findByText('Дослідження не відкривається')).toBeInTheDocument();
  });
});

describe('ModelText', () => {
  it('позначені речення: <mark>, решта звичайний текст', () => {
    const r = detail().reportEn!;
    renderUi(<ModelText report={r} />);
    expect(screen.getByText('No pneumothorax.')).toHaveAttribute('data-flagged', 'true');
  });
});
