import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { AnalysisSettingsState, AuditPage, Connections, ModelCard, Stats } from '../api/types';
import { me } from '../test/fixtures';
import { calls, mockFetch, renderUi } from '../test/render';
import { AboutPage } from './AboutPage';
import { AdminPage } from './AdminPage';
import { presetRange, StatsPage } from './StatsPage';

const admin = () => me({ login: 'admin', roles: ['admin'], rolesUk: ['адміністратор'] });

function stats(over: Partial<Stats> = {}): Stats {
  return {
    period: { from: '2026-11-06', to: '2026-11-12', days: 7, timeZone: 'Europe/Kyiv' },
    studies: { total: 312, dicom: 276, manual: 36 },
    medianToReview: { allMin: 18, allCount: 120, highMin: 7, highCount: 30 },
    deferrable: {
      analyzed: 300,
      deferrable: 87,
      share: 0.29,
      reviewed: 40,
      pathological: 2,
      pathologicalStudies: ['№0012', '№0040'],
    },
    agreement: { agree: 1600, total: 1840, share: 0.87 },
    byDay: [
      { date: '2026-11-11', high: 6, mid: 21, low: 12, other: 1 },
      { date: '2026-11-12', high: 7, mid: 24, low: 14, other: 0 },
    ],
    byClass: [
      {
        className: 'Support Devices',
        nameUk: 'Медичні пристрої',
        agree: 204,
        total: 212,
        share: 0.96,
        low: false,
      },
      { className: 'Pneumonia', nameUk: 'Пневмонія', agree: 67, total: 97, share: 0.69, low: true },
    ],
    settings: [{ thresholdMethod: 'f1', triageTarget: 0.98, studies: 300 }],
    ...over,
  };
}

describe('статистика', () => {
  it('картки з БД, «можна відкласти» з патологією підсвічено, згода по станах з малою згодою', async () => {
    mockFetch({ '/api/stats': stats() });
    renderUi(<StatsPage />);
    expect(await screen.findByTestId('kpi-Досліджень')).toHaveTextContent('312');
    expect(screen.getByText('з них з апарата 276, вручну 36')).toBeInTheDocument();
    expect(screen.getByTestId('kpi-Медіана до перегляду')).toHaveTextContent('18 хв');
    expect(screen.getByText(/першочергові — 7 хв/)).toBeInTheDocument();
    expect(screen.getByTestId('kpi-«Можна відкласти»')).toHaveTextContent('29%');
    expect(screen.getByTestId('deferrable-pathological')).toHaveTextContent('2');
    expect(screen.getByText(/№0012, №0040/)).toBeInTheDocument();
    expect(screen.getByTestId('kpi-Згода лікарів з моделлю')).toHaveTextContent('87%');
    const rows = screen.getAllByTestId('agree-row');
    expect(rows.map((r) => r.getAttribute('data-low'))).toEqual(['false', 'true']);
    expect(rows[1]).toHaveTextContent('Пневмонія69% · 97 (мала згода)');
    expect(screen.getByTestId('stats-settings')).toHaveTextContent('пороги F1, ціль сортування 98% — 300');
    // CSV — лише адміністратору
    expect(screen.queryByRole('link', { name: 'Експорт CSV оцінок' })).not.toBeInTheDocument();
  });

  it('період: кнопки і свій діапазон змінюють запит; адміністратор бачить експорт CSV', async () => {
    const user = userEvent.setup();
    const fn = mockFetch({ '/api/stats': stats() }, { me: admin() });
    renderUi(<StatsPage />, { me: admin() });
    await screen.findByTestId('kpi-Досліджень');
    const r7 = presetRange('7');
    expect(String(fn.mock.calls.find(([u]) => String(u).startsWith('/api/stats'))?.[0])).toBe(
      `/api/stats?from=${r7.from}&to=${r7.to}`,
    );
    await user.click(screen.getByRole('button', { name: 'Сьогодні' }));
    const t = presetRange('today');
    await waitFor(() =>
      expect(fn.mock.calls.some(([u]) => String(u) === `/api/stats?from=${t.from}&to=${t.to}`)).toBe(true),
    );
    expect(screen.getByRole('link', { name: 'Експорт CSV оцінок' })).toHaveAttribute(
      'href',
      `/api/stats/verdicts.csv?from=${t.from}&to=${t.to}`,
    );
    await user.click(screen.getByRole('button', { name: 'Свій період' }));
    expect(screen.getByLabelText('Від')).toBeInTheDocument();
  });

  it('порожній період — зрозумілий текст, без «демо-даних»', async () => {
    mockFetch({
      '/api/stats': stats({
        studies: { total: 0, dicom: 0, manual: 0 },
        medianToReview: { allMin: null, allCount: 0, highMin: null, highCount: 0 },
        deferrable: {
          analyzed: 0,
          deferrable: 0,
          share: null,
          reviewed: 0,
          pathological: 0,
          pathologicalStudies: [],
        },
        agreement: { agree: 0, total: 0, share: null },
        byDay: [{ date: '2026-11-12', high: 0, mid: 0, low: 0, other: 0 }],
        byClass: [],
        settings: [],
      }),
    });
    renderUi(<StatsPage />);
    expect(await screen.findByText('За цей період досліджень немає')).toBeInTheDocument();
    expect(screen.getByText('За цей період досліджень не надходило.')).toBeInTheDocument();
    expect(screen.getByText('За цей період лікарі ще не оцінювали стани.')).toBeInTheDocument();
    expect(screen.getByText('ще жодного підтвердженого висновку')).toBeInTheDocument();
    expect(screen.getByTestId('kpi-Згода лікарів з моделлю')).toHaveTextContent('—');
  });
});

const MODEL: ModelCard = {
  available: true,
  inferenceVersion: '0.1.0',
  device: 'cpu',
  classifier: {
    run: 'run_059',
    arch: 'convnext_small',
    paramsM: 49.47,
    weightsMd5: 'ad3945f0386c',
    promotedAt: null,
  },
  nlp: { decoder: 'transformer', loaded: true },
  metrics: {
    valMacroAuroc: 0.8121,
    valImages: 5405,
    testMacroAuroc: 0.8104,
    testImages: 5296,
    nihMacroAuroc10: 0.785,
    nihImages: 25596,
  },
  guardVersion: 2,
  runtimeInSync: true,
  defaults: { thresholdMethod: 'f1', triageTarget: '0.98' },
  thresholdMethods: ['youden', 'f1', 'spec90'],
  triagePoints: {
    '0.95': { deferred_share: 0.0949, specificity: 0.5 },
    '0.98': { deferred_share: 0.045, specificity: 0.3 },
  },
};
const SETTINGS: AnalysisSettingsState = {
  thresholdMethod: null,
  triageTarget: null,
  updatedAt: null,
  updatedBy: null,
  effective: { thresholdMethod: 'f1', triageTarget: '0.98' },
  defaults: { thresholdMethod: 'f1', triageTarget: '0.98' },
  usage: [{ thresholdMethod: 'f1', triageTarget: 0.98, studies: 24 }],
};
const CONN: Connections = {
  orthanc: { ok: true, version: '1.12', aet: 'MEDISCAN', dicomPort: 4242 },
  inference: { ok: true, version: '0.1.0', device: 'cpu' },
  redis: { ok: true, analysisQueue: { waiting: 0, active: 1 }, resultsQueue: {} },
  db: { ok: true },
  lastStudy: { numberLabel: '№0024', receivedAt: '2026-11-12T10:00:00Z', source: 'manual' },
  // «сьогодні» — відносно поточного часу (тест не залежить від дати запуску)
  lastDeviceStudy: {
    numberLabel: '№0020',
    receivedAt: new Date(Date.now() - 60_000).toISOString(),
    source: 'dicom',
  },
  publicUrl: 'http://localhost:8080',
  pacs: { resultsToPacs: 'confirmed', destination: null, lastExport: null, note: '' },
};
const AUDIT: AuditPage = {
  items: [
    {
      id: '9',
      at: '2026-11-12T08:51:00Z',
      userId: 'u',
      login: 'radiolog1',
      action: 'review_confirmed',
      objectType: 'study',
      objectId: 's',
      details: { number: 431 },
      ip: '10.0.0.5',
    },
    {
      id: '8',
      at: '2026-11-12T08:50:00Z',
      userId: 'a',
      login: 'admin',
      action: 'settings_changed',
      objectType: 'settings',
      objectId: 'analysis',
      details: { changes: [{ key: 'triage_target', from: '0.95', to: '0.98' }] },
      ip: null,
    },
  ],
  total: 60,
  page: 1,
  pageSize: 25,
};
const USERS = [
  {
    id: 'a',
    login: 'admin',
    roles: ['admin'],
    rolesUk: ['адміністратор'],
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
    lockedUntil: null,
    createdAt: '',
  },
  {
    id: 'd',
    login: 'radiolog1',
    roles: ['doctor'],
    rolesUk: ['лікар'],
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: '2026-11-12T08:02:00Z',
    lockedUntil: null,
    createdAt: '',
  },
];

function renderAdmin(over: Record<string, unknown> = {}) {
  const fn = mockFetch(
    {
      '/api/admin/model': MODEL,
      '/api/admin/settings': SETTINGS,
      '/api/admin/connections': CONN,
      '/api/users': USERS,
      '/api/audit': AUDIT,
      ...over,
    },
    { me: { ...admin(), user: { ...admin().user, id: 'a' } } },
  );
  renderUi(<AdminPage />, { me: { ...admin(), user: { ...admin().user, id: 'a' } } });
  return fn;
}

describe('адміністрування', () => {
  it('модель, пороги, сортування з поясненнями, підключення (PACS — лише показ)', async () => {
    renderAdmin();
    expect(await screen.findByTestId('model-card')).toHaveTextContent('0.812 / 0.810 / 0.785');
    expect(screen.getByTestId('method-f1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('target-0.98')).toHaveTextContent('відкладає ~4.5% знімків');
    expect(screen.getByTestId('target-0.95')).toHaveTextContent('відкладає ~9.5% знімків');
    expect(screen.getByTestId('settings-usage')).toHaveTextContent('F1 · 98% — 24');
    expect(await screen.findByText('AE MEDISCAN · порт 4242')).toBeInTheDocument();
    expect(screen.getByText(/^останній №0020 о \d\d:\d\d$/)).toBeInTheDocument();
    expect(screen.getByTestId('pacs-note')).toHaveTextContent(
      'діють після перезапуску api — тому тут лише показ',
    );
  });

  it('зміна порогу -> PUT і пояснення, що діє на нові дослідження', async () => {
    const user = userEvent.setup();
    const fn = renderAdmin({
      'PUT /api/admin/settings': (b: unknown) => ({
        status: 200,
        body: {
          ...SETTINGS,
          thresholdMethod: (b as { thresholdMethod: string }).thresholdMethod,
          effective: { thresholdMethod: 'spec90', triageTarget: '0.98' },
        },
      }),
    });
    await user.click(await screen.findByTestId('method-spec90'));
    expect(await screen.findByTestId('settings-saved')).toHaveTextContent('Діє на нові дослідження');
    expect(calls(fn, 'PUT', '/api/admin/settings')[0][1]?.body).toBe('{"thresholdMethod":"spec90"}');
    expect(screen.getByTestId('method-spec90')).toHaveAttribute('aria-pressed', 'true');
  });

  it('користувачі: створення — тимчасовий пароль один раз; останній адміністратор — пояснення сервера', async () => {
    const user = userEvent.setup();
    renderAdmin({
      'POST /api/users': () => ({
        status: 201,
        body: { user: { ...USERS[1], id: 'n', login: 'lab2' }, temporaryPassword: 'Tmp-pass-123456' },
      }),
      'PUT /api/users/a/roles': () => ({
        status: 409,
        body: {
          message:
            'Це останній активний адміністратор: спершу призначте роль адміністратора іншому користувачу',
        },
      }),
    });
    const rows = await screen.findAllByTestId('user-row');
    expect(rows.map((r) => r.getAttribute('data-login'))).toEqual(['admin', 'radiolog1']);
    expect(rows[0]).toHaveTextContent('(ви)');
    await user.click(screen.getByRole('button', { name: 'Додати' }));
    // модальне вікно Mantine відкривається з переходом — чекаємо поле
    await user.type(await screen.findByLabelText(/Логін/), 'lab2');
    await user.click(screen.getByRole('button', { name: 'Створити' }));
    expect(await screen.findByTestId('temp-password')).toHaveTextContent('Tmp-pass-123456');
    await user.click(screen.getByRole('button', { name: 'Готово' }));
    await waitFor(() => expect(screen.queryByTestId('temp-password')).not.toBeInTheDocument());
    // зняти роль admin з себе (останній адміністратор) — сервер відмовляє, пояснення показано
    await user.click(screen.getByRole('button', { name: 'Дії: admin' }));
    await user.click(await screen.findByText('Змінити ролі'));
    const dialog = await screen.findByRole('dialog', { name: 'Ролі: admin' });
    await user.click(within(dialog).getByLabelText('Адміністратор'));
    await user.click(within(dialog).getByLabelText('Лікар'));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByTestId('users-error')).toHaveTextContent('останній активний адміністратор');
  });

  it('журнал: дії українською, фільтри йдуть у запит і в CSV, пагінація', async () => {
    const user = userEvent.setup();
    const fn = renderAdmin();
    const rows = await screen.findAllByTestId('audit-row');
    expect(rows[0]).toHaveTextContent('підтверджено висновок');
    expect(rows[0]).toHaveTextContent('№0431');
    expect(rows[1]).toHaveTextContent('ціль сортування: 0.95 → 0.98');
    await user.type(screen.getByPlaceholderText('№0431'), '431');
    await user.type(screen.getByPlaceholderText('логін'), 'radiolog1');
    await user.click(screen.getByRole('button', { name: 'Застосувати' }));
    await waitFor(() =>
      expect(
        fn.mock.calls.some(([u]) => String(u).includes('/api/audit?login=radiolog1&study=431&page=1')),
      ).toBe(true),
    );
    expect(screen.getByRole('link', { name: 'Експорт CSV' })).toHaveAttribute(
      'href',
      '/api/audit.csv?login=radiolog1&study=431',
    );
    await user.click(screen.getByRole('button', { name: 'Сторінка 2' }));
    await waitFor(() => expect(fn.mock.calls.some(([u]) => String(u).includes('page=2'))).toBe(true));
  });

  it('сервіс моделі недоступний — зрозуміле повідомлення', async () => {
    renderAdmin({
      '/api/admin/model': { available: false, error: 'Сервіс моделі недоступний: ECONNREFUSED' },
    });
    expect(await screen.findByText('Сервіс моделі недоступний')).toBeInTheDocument();
  });
});

describe('Про систему', () => {
  it('версія, метрики, обмеження, датасети й ліцензії', async () => {
    mockFetch({
      '/api/about': {
        version: '0.1.0',
        facility: 'Лікарня',
        model: {
          run: 'run_059',
          arch: 'convnext_small',
          paramsM: 49.47,
          md5: 'ad3945f0',
          nlpDecoder: 'transformer',
          inferenceVersion: '0.1.0',
          valMacroAuroc: 0.8121,
          valImages: 5405,
          testMacroAuroc: 0.8104,
          testImages: 5296,
          nihMacroAuroc10: 0.785,
          nihImages: 25596,
          perClassTest: { Pneumothorax: 0.8632 },
        },
      },
    });
    renderUi(<AboutPage />);
    expect(await screen.findByTestId('about-model')).toHaveTextContent('0.1.0');
    expect(screen.getByTestId('about-model')).toHaveTextContent('0.810');
    expect(screen.getAllByRole('note')[0]).toHaveTextContent(
      'Не є медичним виробом. Система не сертифікована',
    );
    for (const t of [
      'MIMIC-CXR-JPG v2.1.0 (PhysioNet)',
      'CheXpert-v1.0-small (Stanford)',
      'NIH ChestX-ray14 (NIH Clinical Center)',
      'Orthanc',
      'OHIF Viewer',
    ]) {
      expect(screen.getByText(t)).toBeInTheDocument();
    }
    expect(screen.getByText('0.863')).toBeInTheDocument();
  });
});
