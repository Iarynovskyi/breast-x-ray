import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';

import type { Upload, UploadConfig } from '../api/types';
import { rectFrom, rememberIds, rotatedSize, storedIds } from '../lib/photo';
import { detail, me, review } from '../test/fixtures';
import { calls, mockFetch, renderUi } from '../test/render';
import { MobilePage } from './MobilePage';
import { StudyPage } from './StudyPage';
import { UploadPage } from './UploadPage';
import { UploadViewPage } from './UploadViewPage';

const tech = () => me({ login: 'lab1', roles: ['technician'], rolesUk: ['лаборант'] });

const CONFIG: UploadConfig = {
  mobileUrl: 'https://192.168.1.20:8080/m',
  mobileReachable: true,
  https: true,
  maxUploadMb: 1,
  resultsToPacs: 'confirmed',
};

function upload(over: Partial<Upload> = {}): Upload {
  return {
    id: 'up-1',
    createdAt: new Date().toISOString(),
    kind: 'jpeg',
    kindLabel: 'JPEG',
    device: 'desktop',
    sizeBytes: 3_200_000,
    patientCode: 'П-0201',
    studyId: 's-1',
    numberLabel: '№0398',
    stage: 'done',
    stageLabel: 'Готово',
    stageReason: null,
    warnings: [],
    risk: null,
    riskLabel: null,
    viewPosition: 'PA',
    viewLabel: 'PA',
    error: null,
    ...over,
  };
}

const formOf = (fn: ReturnType<typeof mockFetch>) => {
  const c = calls(fn, 'POST', '/api/uploads');
  return c.map(([, init]) => (init as RequestInit).body as FormData);
};

describe('сторінка «Завантаження»', () => {
  it('QR-код на адресу /m, підказки; список зі станами без ризику для лаборанта', async () => {
    mockFetch(
      {
        '/api/uploads/config': CONFIG,
        '/api/uploads': [
          upload({
            id: 'up-2',
            stage: 'unreliable',
            stageLabel: 'Ненадійний: низький контраст',
            stageReason: 'низький контраст',
            warnings: [{ code: 'low_contrast', severity: 'severe', message: 'Низький контраст.' }],
          }),
          upload(),
        ],
      },
      { me: tech() },
    );
    renderUi(<UploadPage />, { me: tech() });
    expect(await screen.findByText('https://192.168.1.20:8080/m')).toHaveAttribute(
      'data-testid',
      'mobile-url',
    );
    expect(screen.getByRole('img', { name: 'QR-код: https://192.168.1.20:8080/m' })).toBeInTheDocument();
    expect(screen.getByText('Як сфотографувати екран')).toBeInTheDocument();
    const rows = await screen.findAllByTestId('upload-row');
    expect(rows).toHaveLength(2);
    // бейдж — короткий стан, причина — окремим рядком під назвою
    expect(within(rows[0]).getByTestId('upload-status')).toHaveTextContent(/^Ненадійний$/);
    expect(within(rows[0]).getByTestId('upload-reason')).toHaveTextContent('Низький контраст');
    // попередження показано один раз — у рядку причини (без дубля списком)
    expect(within(rows[0]).queryByTestId('upload-warnings')).not.toBeInTheDocument();
    expect(within(rows[0]).getAllByText(/низький контраст/i)).toHaveLength(1);
    // лаборант: лише власний знімок, без переходу в картку
    expect(within(rows[1]).getByRole('link', { name: 'Переглянути знімок' })).toHaveAttribute(
      'href',
      '/uploads/up-1',
    );
    expect(screen.queryByRole('link', { name: 'Відкрити' })).not.toBeInTheDocument();
    expect(screen.getByText(/Результати аналізу бачить лише лікар/)).toBeInTheDocument();
  });

  it('localhost у PUBLIC_URL — попередження, що телефон не відкриє адресу', async () => {
    mockFetch({
      '/api/uploads/config': {
        ...CONFIG,
        mobileReachable: false,
        https: false,
        mobileUrl: 'http://localhost:8080/m',
      },
      '/api/uploads': [],
    });
    renderUi(<UploadPage />);
    expect(await screen.findByText('Телефон цю адресу не відкриє')).toBeInTheDocument();
  });

  it('файли надсилаються з номером пацієнта і проєкцією; ім’я файлу лише в цьому вікні; лікар бачить «Відкрити»', async () => {
    const user = userEvent.setup();
    let list: Upload[] = [];
    const fn = mockFetch({
      '/api/uploads/config': CONFIG,
      '/api/uploads': () => ({ status: 200, body: list }),
      '/api/patients': [{ code: 'П-0201', studies: 2, lastStudyAt: null }],
      'POST /api/uploads': () => {
        list = [upload({ id: 'up-9', stage: 'done', stageLabel: 'Готово · першочергово', risk: 'high' })];
        return { status: 200, body: { items: [{ index: 0, ok: true, upload: list[0], error: null }] } };
      },
    });
    renderUi(<UploadPage />);
    await screen.findByText(/192\.168\.1\.20|localhost/);
    await user.type(screen.getByPlaceholderText('П-…, або залиште порожнім для нового'), 'П-0201');
    const file = new File(['\xff\xd8\xff jpeg'], 'IMG_0841.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByTestId('file-input'), file);
    await waitFor(() => expect(formOf(fn)).toHaveLength(1));
    const form = formOf(fn)[0];
    expect(form.get('patientCode')).toBe('П-0201');
    expect(form.get('view')).toBe('auto');
    expect(form.get('device')).toBe('desktop');
    expect((form.get('files') as File).name).toBe('IMG_0841.jpg');
    const row = (await screen.findAllByTestId('upload-row'))[0];
    expect(within(row).getByText('IMG_0841.jpg')).toBeInTheDocument();
    expect(await within(row).findByText('Готово · першочергово')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Відкрити' })).toHaveAttribute('href', '/studies/s-1');
  });

  it('завеликий файл відсіюється в браузері', async () => {
    const user = userEvent.setup();
    const fn = mockFetch({ '/api/uploads/config': CONFIG, '/api/uploads': [] });
    renderUi(<UploadPage />);
    await screen.findByText(/192\.168\.1\.20|localhost/);
    await user.upload(
      screen.getByTestId('file-input'),
      new File([new Uint8Array(1024 * 1024 + 1)], 'big.png', { type: 'image/png' }),
    );
    expect(await screen.findByTestId('upload-error')).toHaveTextContent('Файл більший за 1 МБ');
    expect(formOf(fn)).toHaveLength(0);
  });

  it('конфлікт пацієнта в DICOM: вікно вибору і повтор з patientChoice', async () => {
    const user = userEvent.setup();
    let n = 0;
    const fn = mockFetch({
      '/api/uploads/config': CONFIG,
      '/api/uploads': [],
      'POST /api/uploads': () =>
        ++n === 1
          ? {
              status: 409,
              body: {
                code: 'PATIENT_CONFLICT',
                message: 'У файлі DICOM інший пацієнт, ніж П-0007. Оберіть, до кого додати знімок.',
                selectedCode: 'П-0007',
                conflicts: [{ index: 0, filePatientCode: 'П-0042', canUseSelected: true }],
              },
            }
          : {
              status: 200,
              body: { items: [{ index: 0, ok: true, upload: upload({ id: 'up-c' }), error: null }] },
            },
    });
    renderUi(<UploadPage />);
    await screen.findByText(/192\.168\.1\.20|localhost/);
    await user.upload(screen.getByTestId('file-input'), new File(['DICM'], 'chest.dcm'));
    const modal = await screen.findByTestId('conflict-modal');
    expect(modal).toHaveTextContent('у файлі — пацієнт П-0042');
    await user.click(within(modal).getByRole('button', { name: 'Додати до П-0007' }));
    await waitFor(() => expect(formOf(fn)).toHaveLength(2));
    expect(formOf(fn)[1].get('patientChoice')).toBe('selected');
  });
});

describe('перегляд свого знімка', () => {
  it('лаборант: знімок, стан і якість — без результатів моделі', async () => {
    mockFetch(
      {
        '/api/uploads/up-1': upload({
          stage: 'unreliable',
          stageLabel: 'Ненадійний: схоже, це не рентгенограма',
          warnings: [{ code: 'not_xray', severity: 'severe', message: 'Схоже, це не рентгенограма.' }],
        }),
      },
      { me: tech() },
    );
    renderUi(
      <Routes>
        <Route path="/uploads/:id" element={<UploadViewPage />} />
      </Routes>,
      { route: '/uploads/up-1', me: tech() },
    );
    expect(await screen.findByText(/Знімок · пацієнт П-0201 · дослідження №0398/)).toBeInTheDocument();
    expect(screen.getByTestId('quality-alert')).toHaveTextContent('Схоже, це не рентгенограма.');
    expect(screen.getByRole('img', { name: /Завантажений знімок/ }).querySelector('img')).toHaveAttribute(
      'src',
      '/api/uploads/up-1/image',
    );
    expect(screen.queryByText(/Теплова карта/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /картку дослідження/ })).not.toBeInTheDocument();
  });

  it('чужий знімок — 404 і пояснення', async () => {
    mockFetch({}, { me: tech() });
    renderUi(
      <Routes>
        <Route path="/uploads/:id" element={<UploadViewPage />} />
      </Routes>,
      { route: '/uploads/other', me: tech() },
    );
    expect(await screen.findByText('Знімок не знайдено')).toBeInTheDocument();
    expect(screen.getByText(/лише знімки, які ви завантажили самі/)).toBeInTheDocument();
  });
});

describe('мобільна сторінка /m', () => {
  beforeEach(() => localStorage.clear());

  it('номер пацієнта, камера й галерея, «Надіслано з цього телефона» — лише id з цього телефона', async () => {
    rememberIds(['up-m1']);
    mockFetch(
      {
        '/api/uploads/config': CONFIG,
        '/api/uploads': [
          upload({
            id: 'up-m1',
            device: 'mobile',
            stage: 'unreliable',
            stageLabel: 'Ненадійний: розмито',
            stageReason: 'розмито',
          }),
          upload({ id: 'up-other', device: 'mobile' }),
        ],
      },
      { me: tech() },
    );
    renderUi(<MobilePage />, { me: tech() });
    expect(screen.getByPlaceholderText('П-… (порожньо — новий пацієнт)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Зробити фото/ })).toBeInTheDocument();
    expect(screen.getByTestId('camera-input')).toHaveAttribute('capture', 'environment');
    expect(screen.getByTestId('camera-input')).toHaveAttribute('accept', 'image/*');
    expect(screen.getByTestId('gallery-input')).not.toHaveAttribute('capture');
    const rows = await screen.findAllByTestId('mobile-upload');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByTestId('mobile-upload-number')).toHaveTextContent('П-0201 · №0398');
    expect(within(rows[0]).getByTestId('mobile-upload-number')).toHaveStyle({ whiteSpace: 'nowrap' });
    // короткий бейдж справа, причина — окремим рядком з переносом
    expect(within(rows[0]).getByTestId('upload-status')).toHaveTextContent(/^Перезняти$/);
    const reason = within(rows[0]).getByTestId('upload-reason');
    expect(reason).toHaveTextContent('Розмито');
    expect(reason).toHaveStyle({ whiteSpace: 'normal', overflowWrap: 'anywhere' });
  });
});

describe('обробка фото', () => {
  it('поворот міняє сторони; рамка з двох точок у межах 0..1; дрібний дотик — не рамка', () => {
    expect(rotatedSize(4000, 3000, 90)).toEqual({ w: 3000, h: 4000 });
    expect(rotatedSize(4000, 3000, 180)).toEqual({ w: 4000, h: 3000 });
    expect(rectFrom({ x: 0.8, y: 0.9 }, { x: 0.2, y: -0.1 })).toEqual({
      x: 0.2,
      y: 0,
      w: 0.6000000000000001,
      h: 0.9,
    });
    expect(rectFrom({ x: 0.5, y: 0.5 }, { x: 0.51, y: 0.52 })).toBeNull();
  });

  it('id надісланих з телефона запам’ятовуються (без даних пацієнта)', () => {
    localStorage.clear();
    rememberIds(['a', 'b']);
    rememberIds(['c', 'a']);
    expect(storedIds()).toEqual(['c', 'a', 'b']);
  });
});

describe('картка: фаза 3', () => {
  it('позначка «Після підтвердження надійшли нові знімки», повторний аналіз і PACS, примітка до шаблону', async () => {
    const d = detail({
      status: 'reviewed',
      review: review({ confirmed: { login: 'radiolog1', at: new Date().toISOString() }, editable: false }),
      summaryNote: 'Шаблон висновку сформовано автоматично за результатами класифікації (14 станів).',
      newImagesAfterReview: { count: 2, at: '2026-11-12T08:15:00Z' },
      analysisHistory: [
        {
          createdAt: '2026-11-12T07:00:00Z',
          reason: 'initial',
          viewPosition: 'LL',
          modelVersion: 'm',
          current: false,
        },
        {
          createdAt: '2026-11-12T07:10:00Z',
          reason: 'better_view',
          viewPosition: 'PA',
          modelVersion: 'm',
          current: true,
        },
      ],
      pacsExports: [
        {
          version: 1,
          kind: 'confirmed',
          kindLabel: 'Підтверджено лікарем',
          createdAt: '2026-11-12T08:00:00Z',
          stored: true,
          forwardedAt: null,
          error: null,
        },
      ],
    });
    mockFetch({
      [`/api/studies/${d.id}`]: d,
      [`POST /api/studies/${d.id}/lock`]: d.review,
      [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
    });
    renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}` },
    );
    const banner = await screen.findByTestId('new-images-banner');
    expect(banner).toHaveTextContent('Після підтвердження надійшли нові знімки (2,');
    expect(banner).toHaveTextContent('Статус не змінено');
    const note = screen.getByTestId('history-note');
    expect(note).toHaveTextContent('Повторний аналіз: надійшла краща проєкція (бічна → PA)');
    expect(note).toHaveTextContent('У PACS: версія 1 — підтверджено лікарем');
    expect(screen.getByTestId('summary-note')).toHaveTextContent('Шаблон висновку сформовано автоматично');
  });
});
