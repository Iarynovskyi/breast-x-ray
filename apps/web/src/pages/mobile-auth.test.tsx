import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router';

import type { StudyDetail } from '../api/types';
import { afterLogin, afterLogout, homeFor } from '../auth/access';
import { RequireAuth } from '../auth/RequireAuth';
import { detail, item, me, predictions, summary } from '../test/fixtures';
import { mockFetch, renderUi } from '../test/render';
import { AboutPage } from './AboutPage';
import { LoginPage } from './LoginPage';
import { MobilePage } from './MobilePage';
import { StudyPage } from './StudyPage';
import { WorklistPage } from './WorklistPage';

afterEach(() => vi.unstubAllGlobals());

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

const NOTE = 'Не вище «можливо», бо модель знайшла можливу патологію: перелом (21%).';
const RULE =
  '«Без патологій» не буває вище «можливо», якщо модель знайшла хоча б одну патологію (вище її порогу).';

describe('«Без патологій · можливо · 60 %»: чому не вище', () => {
  it('біля рядка: підказка з фактичних даних (aria-describedby); у легенді: правило одним реченням', async () => {
    const d = detail();
    const preds = predictions({ 'No Finding': 0.6, Fracture: 0.21 }).map((p) =>
      p.name_en === 'No Finding'
        ? {
            ...p,
            level: 'possible' as const,
            is_detected: false,
            level_note: {
              pathologies: [{ name_en: 'Fracture', probability: 0.21, level: 'possible' as const }],
            },
          }
        : p.name_en === 'Fracture'
          ? { ...p, threshold: 0.15, level: 'possible' as const }
          : p,
    );
    renderStudy({ ...d, analysis: { ...d.analysis!, predictions: preds } });
    const list = await screen.findByRole('region', { name: 'Стани' });
    await userEvent.click(within(list).getByText('Показати всі 14 станів'));
    const btn = within(list).getByRole('button', { name: /^Без патологій: можливо, 60%/ });
    expect(btn).toHaveAccessibleDescription(NOTE);
    const row = btn.closest('[data-testid^="condition-"]') as HTMLElement;
    expect(within(row).getByTestId('level-note')).toHaveTextContent(NOTE);
    expect(within(list).getAllByTestId('level-note')).toHaveLength(1);
    expect(within(list).getByTestId('level-legend')).toHaveTextContent(RULE);
  });
});

describe('«Про систему»: правило ризику з api', () => {
  it('рівні й ризик: тексти з api; застарілого «лише за патологією «ймовірно»» немає', async () => {
    const riskRule =
      '«Першочергово»: критичний стан (пневмоторакс, плевральний випіт, набряк легень) з рівнем «ймовірно» ' +
      'або будь-яка патологія з імовірністю від 70%.';
    mockFetch({
      '/api/about': {
        version: '0.1.0',
        facility: 'Лікарня',
        rules: {
          level: { likelyMin: 0.5, displayMethod: 'spec90', noFindingCapped: true },
          risk: {
            critical: ['Pneumothorax', 'Pleural Effusion', 'Edema'],
            highProbability: 0.7,
            nonPathology: ['No Finding', 'Support Devices'],
          },
        },
        model: null,
      },
    });
    renderUi(<AboutPage />);
    expect(await screen.findByTestId('about-risk-rule')).toHaveTextContent(`Ризик сортування. ${riskRule}`);
    expect(screen.getByTestId('about-risk-rule')).toHaveTextContent(
      '«Без патологій» і «Медичні пристрої» патологією не вважаються.',
    );
    expect(screen.getByTestId('about-level-rule')).toHaveTextContent('Поріг показу «можливо»');
    expect(screen.getByTestId('about-level-rule')).toHaveTextContent(RULE);
    expect(document.body).not.toHaveTextContent('лише за патологією з рівнем «ймовірно»');
  });
});

describe('вихід з /m і вхід на телефоні', () => {
  it('після входу: next=/m має перевагу; на вузькому екрані лаборант без next іде на /m', () => {
    expect(afterLogin('/m', ['technician'])).toBe('/m');
    expect(afterLogin('/m', ['doctor'])).toBe('/m');
    expect(afterLogin('/m', ['admin'])).toBe('/admin');
    expect(homeFor(['technician'], true)).toBe('/m');
    expect(homeFor(['technician'], false)).toBe('/upload');
    expect(homeFor(['doctor', 'technician'], true)).toBe('/');
    expect(afterLogin(null, ['technician'], true)).toBe('/m');
    expect(afterLogin('/upload', ['technician'], true)).toBe('/upload');
    expect(afterLogout('/m')).toBe('/login?next=%2Fm');
    expect(afterLogout('/stats')).toBe('/login');
  });

  it('«Вийти» на /m -> /login?next=/m', async () => {
    function LoginProbe() {
      const loc = useLocation();
      return <div>Вхід{loc.search}</div>;
    }
    mockFetch(
      { 'POST /api/auth/logout': () => ({ status: 204 }), '/api/uploads/config': {}, '/api/uploads': [] },
      { me: me({ roles: ['technician'] }) },
    );
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route
          path="/m"
          element={
            <RequireAuth>
              <MobilePage />
            </RequireAuth>
          }
        />
      </Routes>,
      { route: '/m', me: me({ roles: ['technician'] }) },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Вийти' }));
    expect(await screen.findByText('Вхід?next=%2Fm')).toBeInTheDocument();
  });

  it('вхід на вузькому екрані: лаборант без next іде на /m', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) =>
        ({
          matches: q === '(max-width: 767px)',
          media: q,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          onchange: null,
          dispatchEvent: () => false,
        }) as MediaQueryList,
    );
    mockFetch({}, { me: me({ roles: ['technician'] }) });
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/m" element={<div>Телефонна сторінка</div>} />
        <Route path="/upload" element={<div>Десктопне завантаження</div>} />
      </Routes>,
      { route: '/login', me: me({ roles: ['technician'] }) },
    );
    expect(await screen.findByText('Телефонна сторінка')).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe('проєкція «визначити автоматично»', () => {
  it('у списку і в заголовку картки: підпис з api («фронтальна (авто)»), а не «проєкція не вказана»', async () => {
    mockFetch({
      '/api/studies/summary': summary,
      '/api/studies': {
        items: [item({ viewPosition: null, viewCode: 'frontal_auto' })],
        total: 1,
        page: 1,
        pageSize: 25,
      },
    });
    renderUi(<WorklistPage live="live" />);
    expect((await screen.findAllByText(/фронтальна \(авто\)/)).length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent('проєкція не вказана');
  });

  it('картка: «фронтальна (авто)» у заголовку', async () => {
    renderStudy(detail({ viewPosition: null, viewCode: 'frontal_auto' }));
    expect(
      await screen.findByRole('heading', { name: /Пацієнт П-\d+ · дослідження №\d+ · фронтальна \(авто\)/ }),
    ).toBeInTheDocument();
  });
});
