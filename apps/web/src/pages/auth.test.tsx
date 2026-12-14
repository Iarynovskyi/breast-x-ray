import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router';

import { afterLogin, canOpen, homeFor, safeNext } from '../auth/access';
import { RequireAuth } from '../auth/RequireAuth';
import { mmss, SessionWatcher } from '../auth/SessionWatcher';
import { initials, Layout } from '../components/Layout';
import { detail, me, review, summary } from '../test/fixtures';
import { calls, mockFetch, renderUi } from '../test/render';
import { ChangePasswordPage, newPasswordProblem } from './ChangePasswordPage';
import { LoginPage } from './LoginPage';
import { StudyPage } from './StudyPage';

afterEach(() => vi.unstubAllGlobals());

const Home = () => <div>Головна сторінка</div>;

describe('вхід', () => {
  it('неправильний пароль: повідомлення сервера; пароль очищається', async () => {
    mockFetch(
      {
        'POST /api/auth/login': () => ({ status: 401, body: { message: 'Неправильний логін або пароль' } }),
      },
      { me: null },
    );
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>,
      { route: '/login', me: null },
    );
    await userEvent.type(screen.getByLabelText('Логін'), 'radiolog1');
    await userEvent.type(screen.getByLabelText('Пароль'), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Неправильний логін або пароль');
    expect(screen.getByLabelText('Пароль')).toHaveValue('');
    expect(screen.getByText(/Локальний сервер лікарні/)).toBeInTheDocument();
    expect(screen.getByText(/Не є медичним виробом/)).toBeInTheDocument();
  });

  it('успіх: повернення на сторінку з next', async () => {
    const fetch = mockFetch({ 'POST /api/auth/login': me() }, { me: null });
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/studies/x" element={<Home />} />
      </Routes>,
      { route: '/login?next=%2Fstudies%2Fx', me: null },
    );
    await userEvent.type(screen.getByLabelText('Логін'), 'radiolog1');
    await userEvent.type(screen.getByLabelText('Пароль'), 'correct-password');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByText('Головна сторінка')).toBeInTheDocument();
    const [, init] = calls(fetch, 'POST', '/api/auth/login')[0];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      login: 'radiolog1',
      password: 'correct-password',
    });
  });

  it('next, лише внутрішній шлях', () => {
    expect(safeNext('/studies/1')).toBe('/studies/1');
    expect(safeNext('//evil.example')).toBeNull();
    expect(safeNext('/\\evil.example')).toBeNull();
    expect(safeNext('https://evil.example')).toBeNull();
    expect(safeNext('/login?next=%2F')).toBeNull();
    expect(safeNext(null)).toBeNull();
  });

  it('після входу: next, якщо доступний ролі, інакше домашня сторінка ролі', () => {
    expect(homeFor(['doctor'])).toBe('/');
    expect(homeFor(['technician'])).toBe('/upload');
    expect(homeFor(['admin'])).toBe('/admin');
    expect(homeFor(['admin', 'doctor'])).toBe('/');
    expect(canOpen('/studies/x?y=1', ['technician'])).toBe(false);
    expect(canOpen('/about', ['technician'])).toBe(true);
    expect(afterLogin('/studies/x', ['doctor'])).toBe('/studies/x');
    expect(afterLogin('/studies/x', ['technician'])).toBe('/upload');
    expect(afterLogin('/admin', ['doctor'])).toBe('/');
    expect(afterLogin('/stats', ['admin'])).toBe('/stats');
    expect(afterLogin('/upload', ['admin'])).toBe('/admin');
    expect(afterLogin('//evil.example', ['technician'])).toBe('/upload');
    expect(afterLogin(null, ['admin'])).toBe('/admin');
  });

  it('лаборант входить з next на картку лікаря: потрапляє на завантаження, а не на «Недостатньо прав»', async () => {
    mockFetch({ 'POST /api/auth/login': me({ roles: ['technician'] }) }, { me: null });
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/upload" element={<div>Сторінка завантаження</div>} />
        <Route path="/studies/x" element={<div>Картка</div>} />
      </Routes>,
      { route: '/login?next=%2Fstudies%2Fx', me: null },
    );
    await userEvent.type(screen.getByLabelText('Логін'), 'lab');
    await userEvent.type(screen.getByLabelText('Пароль'), 'correct-password');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByText('Сторінка завантаження')).toBeInTheDocument();
  });

  it('«Вийти»: на /login без next (а після тайм-ауту next лишається)', async () => {
    function LoginProbe() {
      const loc = useLocation();
      return <div>Вхід{loc.search || ' (без next)'}</div>;
    }
    mockFetch({ 'POST /api/auth/logout': () => ({ status: 204 }), '/api/studies/summary': summary });
    renderUi(
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route
          path="/stats"
          element={
            <RequireAuth>
              <Layout live="live">
                <Home />
              </Layout>
            </RequireAuth>
          }
        />
      </Routes>,
      { route: '/stats' },
    );
    await userEvent.click(await screen.findByTestId('user-menu-button'));
    await userEvent.click(await screen.findByRole('button', { name: 'Вийти' }));
    expect(await screen.findByText('Вхід (без next)')).toBeInTheDocument();
  });

  it('без входу: перенаправлення на /login; якщо треба змінити пароль, на /change-password', async () => {
    mockFetch({}, { me: null });
    renderUi(
      <Routes>
        <Route path="/login" element={<div>Сторінка входу</div>} />
        <Route
          path="/"
          element={
            <RequireAuth>
              <Home />
            </RequireAuth>
          }
        />
      </Routes>,
      { me: null },
    );
    expect(await screen.findByText('Сторінка входу')).toBeInTheDocument();

    mockFetch({});
    renderUi(
      <Routes>
        <Route path="/change-password" element={<div>Зміна пароля</div>} />
        <Route
          path="/"
          element={
            <RequireAuth>
              <Home />
            </RequireAuth>
          }
        />
      </Routes>,
      { me: me({ mustChangePassword: true }) },
    );
    expect(await screen.findByText('Зміна пароля')).toBeInTheDocument();
  });

  it('сторінка картки, лише лікарю', async () => {
    mockFetch({});
    renderUi(
      <Routes>
        <Route
          path="/"
          element={
            <RequireAuth roles={['doctor']}>
              <Home />
            </RequireAuth>
          }
        />
      </Routes>,
      { me: me({ roles: ['technician'] }) },
    );
    expect(await screen.findByText('Недостатньо прав')).toBeInTheDocument();
  });
});

describe('зміна пароля', () => {
  it('перевірка на клієнті', () => {
    expect(newPasswordProblem('short', 'short', 'u')).toMatch(/щонайменше 10/);
    expect(newPasswordProblem('radiolog12', 'radiolog12', 'Radiolog12')).toMatch(/логіном/);
    expect(newPasswordProblem('long-password-1', 'long-password-2', 'u')).toBe('Паролі не збігаються');
    expect(newPasswordProblem('long-password-1', 'long-password-1', 'u')).toBeNull();
  });

  it('після скидання адміном: пояснення; помилка сервера показується', async () => {
    mockFetch({
      'POST /api/auth/password': () => ({ status: 400, body: { message: 'Поточний пароль неправильний' } }),
    });
    renderUi(<ChangePasswordPage />, { me: me({ mustChangePassword: true }) });
    expect(screen.getByText(/Пароль задав або скинув адміністратор/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Тимчасовий пароль'), 'temp-password');
    await userEvent.type(screen.getByLabelText('Новий пароль'), 'new-long-pass-1');
    await userEvent.type(screen.getByLabelText('Повторіть новий пароль'), 'new-long-pass-1');
    await userEvent.click(screen.getByRole('button', { name: 'Змінити пароль' }));
    expect(await screen.findByText('Поточний пароль неправильний')).toBeInTheDocument();
  });
});

describe('сесія', () => {
  it('за 2 хв до тайм-ауту: попередження з відліком і «Продовжити роботу»', async () => {
    const m = me();
    m.session.idleExpiresAt = new Date(Date.now() + 90_000).toISOString();
    const fetch = mockFetch({}, { me: m });
    renderUi(<SessionWatcher />, { me: m });
    expect(await screen.findByText('Сесія скоро завершиться', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByTestId('session-countdown').textContent).toMatch(/^1:[23]\d$/);
    await userEvent.click(screen.getByRole('button', { name: 'Продовжити роботу' }));
    await waitFor(() => expect(calls(fetch, 'POST', '/api/auth/heartbeat').length).toBeGreaterThan(0));
    expect(mmss(61_000)).toBe('1:01');
  });
});

describe('меню', () => {
  it('користувач, ролі, «Вийти»; пункти за роллю', async () => {
    mockFetch({ '/api/studies/summary': summary });
    renderUi(
      <Layout live="live">
        <div />
      </Layout>,
      { me: me({ login: 'lab.tech', roles: ['technician'] }) },
    );
    expect(screen.getByTestId('current-user')).toHaveTextContent('lab.tech');
    expect(screen.queryByRole('button', { name: 'Вийти' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Меню користувача lab.tech' }));
    const menu = await screen.findByTestId('user-menu');
    expect(within(menu).getByTestId('user-roles')).toHaveTextContent('лаборант');
    expect(within(menu).getByTestId('language-switch')).toBeInTheDocument();
    expect(within(menu).getByTestId('theme-switch')).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Змінити пароль' })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Вийти' })).toBeInTheDocument();
    expect(within(menu).queryByRole('switch')).not.toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Головне меню' });
    expect(within(nav).getByText('Завантаження')).toBeInTheDocument();
    expect(within(nav).queryByText('Статистика')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Адміністрування')).not.toBeInTheDocument();
    expect(initials('ivan.petrenko')).toBe('IP');
    expect(initials('radiolog1')).toBe('RA');
  });
});

describe('рецензія в картці', () => {
  function renderStudy(routes: Record<string, unknown>, d = detail()) {
    const fetch = mockFetch({
      [`/api/studies/${d.id}`]: d,
      [`POST /api/studies/${d.id}/lock`]: d.review,
      [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
      ...routes,
    });
    renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}` },
    );
    return fetch;
  }

  it('✗ відкриває коментар; зміни зберігаються автоматично', async () => {
    const d = detail();
    const fetch = renderStudy({
      [`PUT /api/studies/${d.id}/review`]: (body: unknown) => ({
        status: 200,
        body: { ...d.review, ...(body as object), verdicts: [] },
      }),
    });
    const btn = await screen.findByRole('button', { name: 'Не згоден: Пневмоторакс' });
    await userEvent.click(btn);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    const comment = screen.getByLabelText('Коментар: Пневмоторакс');
    await userEvent.type(comment, 'складка шкіри');
    await waitFor(
      () => expect(calls(fetch, 'PUT', `/api/studies/${d.id}/review`).length).toBeGreaterThan(0),
      {
        timeout: 3000,
      },
    );
    const last = calls(fetch, 'PUT', `/api/studies/${d.id}/review`).at(-1)!;
    expect(JSON.parse(String((last[1] as RequestInit).body))).toEqual({
      verdicts: [{ classId: 12, verdict: 'disagree', comment: 'складка шкіри' }],
    });
    expect(calls(fetch, 'POST', `/api/studies/${d.id}/lock`)).toHaveLength(1);
  });

  it('«Підтвердити» -> плашка «Підтверджено», PDF доступний, редагування закрите', async () => {
    const d = detail();
    const confirmed = review({
      confirmed: { login: 'radiolog1', at: new Date().toISOString() },
      editable: false,
      readOnlyReason: 'confirmed',
      lock: null,
      canUnconfirm: true,
    });
    renderStudy({ [`POST /api/studies/${d.id}/review/confirm`]: confirmed });
    await userEvent.click(await screen.findByRole('button', { name: 'Підтвердити висновок' }));
    expect(await screen.findByText(/Підтверджено лікарем radiolog1 о/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Експорт PDF' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Скасувати підтвердження' })).toBeInTheDocument();
    expect(screen.getByLabelText('Висновок лікаря')).toHaveAttribute('readonly');
    expect(screen.getAllByRole('button', { name: /^Згоден:/ })[0]).toBeDisabled();
  });

  it('«В роботі» в іншого лікаря, лише перегляд і «Взяти на себе»', async () => {
    const d = detail({
      review: review({
        lock: { login: 'ivanenko', until: new Date(Date.now() + 300_000).toISOString(), mine: false },
        editable: false,
        readOnlyReason: 'locked',
      }),
    });
    const fetch = renderStudy({}, d);
    const banner = await screen.findByTestId('lock-banner');
    expect(banner).toHaveTextContent('В роботі · ivanenko');
    expect(screen.getByRole('button', { name: 'Підтвердити висновок' })).toBeDisabled();
    await userEvent.click(within(banner).getByRole('button', { name: 'Взяти на себе' }));
    await waitFor(() =>
      expect(
        calls(fetch, 'POST', `/api/studies/${d.id}/lock`).some(
          ([, init]) => JSON.parse(String((init as RequestInit).body)).mode === 'takeover',
        ),
      ).toBe(true),
    );
  });
});
