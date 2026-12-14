import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';

import type { InputCheck, StudyDetail, Upload } from '../api/types';
import i18n from '../i18n';
import { rememberIds } from '../lib/photo';
import { detail, me } from '../test/fixtures';
import { mockFetch, renderUi } from '../test/render';
import { AboutPage } from './AboutPage';
import { MobilePage } from './MobilePage';
import { StudyPage } from './StudyPage';
import { UploadPage } from './UploadPage';

const tech = (locale: 'uk' | 'en' = 'uk') => me({ login: 'lab1', roles: ['technician'], locale });
const NOT_XRAY = { code: 'not_xray', severity: 'severe' as const, message: '-', params: {} };
const MAYBE = { code: 'maybe_not_xray', severity: 'warning' as const, message: '-', params: {} };

function upload(over: Partial<Upload> = {}): Upload {
  return {
    id: 'up-1',
    createdAt: new Date().toISOString(),
    kind: 'jpeg',
    kindLabel: 'JPEG',
    device: 'mobile',
    sizeBytes: 100_000,
    patientCode: 'П-0201',
    studyId: 's-1',
    numberLabel: '№0398',
    stage: 'done',
    stageReason: null,
    warnings: [],
    risk: null,
    viewPosition: null,
    viewCode: 'unknown',
    error: null,
    ...over,
  };
}

const UPLOADS = [
  upload({ id: 'up-no', stage: 'unreliable', stageReason: NOT_XRAY, warnings: [NOT_XRAY] }),
  upload({ id: 'up-maybe', numberLabel: '№0399', warnings: [MAYBE] }),
  upload({ id: 'up-ok', numberLabel: '№0400' }),
];

function renderMobile(lang: 'uk' | 'en') {
  localStorage.clear();
  rememberIds(UPLOADS.map((u) => u.id));
  mockFetch({ '/api/uploads/config': {}, '/api/uploads': UPLOADS }, { me: tech(lang) });
  return renderUi(<MobilePage />, { me: tech(lang) });
}

describe('/m: «Перезняти» і «Перевірте, чи це рентгенограма»', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('українською', async () => {
    await i18n.changeLanguage('uk');
    renderMobile('uk');
    const rows = await screen.findAllByTestId('mobile-upload');
    expect(rows).toHaveLength(3);
    const [no, maybe, ok] = rows;
    expect(within(no).getByTestId('upload-status')).toHaveTextContent(/^Перезняти$/);
    expect(within(no).getByTestId('upload-reason')).toHaveTextContent(/^Схоже, це не рентгенограма/);
    expect(within(no).queryByTestId('check-xray')).not.toBeInTheDocument();
    expect(within(maybe).getByTestId('upload-status')).toHaveTextContent('Готово');
    expect(within(maybe).getByTestId('check-xray')).toHaveTextContent('Перевірте, чи це рентгенограма');
    expect(within(ok).queryByTestId('check-xray')).not.toBeInTheDocument();
  });

  it('англійською', async () => {
    await i18n.changeLanguage('en');
    renderMobile('en');
    const [no, maybe] = await screen.findAllByTestId('mobile-upload');
    expect(within(no).getByTestId('upload-status')).toHaveTextContent(/^Retake$/);
    expect(within(no).getByTestId('upload-reason')).toHaveTextContent(/^This does not look like an X-ray/);
    expect(within(maybe).getByTestId('check-xray')).toHaveTextContent('Check that this is an X-ray');
  });
});

describe('/upload: попередження в списку', () => {
  it('ненадійний: причина; сумнів: «Перевірте, чи це рентгенограма» серед попереджень', async () => {
    await i18n.changeLanguage('uk');
    mockFetch(
      {
        '/api/uploads/config': { mobileUrl: '', mobileReachable: false, https: false, maxUploadMb: 20 },
        '/api/uploads': UPLOADS.map((u) => ({ ...u, device: 'desktop' as const })),
      },
      { me: tech() },
    );
    renderUi(<UploadPage />, { me: tech() });
    const rows = await screen.findAllByTestId('upload-row');
    expect(within(rows[0]).getByTestId('upload-reason')).toHaveTextContent('Схоже, це не рентгенограма');
    expect(within(rows[1]).getByTestId('upload-warnings')).toHaveTextContent(
      'Перевірте, чи це рентгенограма: зображення може не бути рентгенограмою грудної клітки.',
    );
  });
});

describe('картка: сумнів «рентген чи ні»', () => {
  function withWarnings(
    warnings: StudyDetail['analysis'] extends infer A
      ? A extends { inputWarnings: infer W }
        ? W
        : never
      : never,
  ): StudyDetail {
    const d = detail();
    return { ...d, analysis: { ...d.analysis!, inputWarnings: warnings } };
  }

  it('maybe_not_xray: окремий рядок нагорі, у переліку якості не дублюється', async () => {
    await i18n.changeLanguage('uk');
    const d = withWarnings([{ ...MAYBE, params: {} } as never]);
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
    const note = await screen.findByTestId('check-xray');
    expect(note).toHaveTextContent('Перевірте, чи це рентгенограма: модель не впевнена');
    const triage = screen.getByRole('region', { name: 'Сортування' });
    expect(within(triage).getAllByText(/Перевірте, чи це рентгенограма/)).toHaveLength(1);
    expect(triage).toHaveTextContent('Якість знімка: без зауважень');
  });
});

describe('«Про систему»: перевірка входу', () => {
  const CHECK: InputCheck = {
    arch: 'mobilenetv3_small_100',
    threshold: 0.042,
    softThreshold: 0.00001,
    xray: {
      hardClean: { rate: 0.0011, ci95: [0.0006, 0.0018], k: 13, n: 12185 },
      hardPhoto: { rate: 0.0046, ci95: [0.0035, 0.006], k: 56, n: 12185 },
      softClean: { rate: 0.0058, ci95: [0.0046, 0.0073], k: 71, n: 12185 },
      softPhoto: { rate: 0.0274, ci95: [0.0247, 0.0305], k: 334, n: 12185 },
    },
    notXray: {
      imagenette_val_gray: { rate: 1, ci95: [0.999, 1], k: 3925, n: 3925 },
      lfw_test: { rate: 1, ci95: [0.9981, 1], k: 2006, n: 2006 },
    },
  };

  it.each([
    [
      'uk',
      '«Перезняти»: 0,11% знімків з апарата і 0,46% фото екрана; попередження: 0,58% і 2,74%',
      /^фото предметів \(сірі\): 100% з 3\s925; обличчя \(сірі\): 100% з 2\s006$/,
    ],
    [
      'en',
      '“Retake”: 0.11% of device images and 0.46% of screen photos; warning: 0.58% and 2.74%',
      /^photos of objects \(grey\): 100% of 3,925; faces \(grey\): 100% of 2,006$/,
    ],
  ] as const)('%s', async (lang, xray, notXray) => {
    await i18n.changeLanguage(lang);
    mockFetch(
      { '/api/about': { version: '0.1.0', facility: '-', model: { run: 'run_062', inputCheck: CHECK } } },
      { me: me({ locale: lang }) },
    );
    renderUi(<AboutPage />, { me: me({ locale: lang }) });
    const block = await screen.findByTestId('input-check');
    expect(block).toHaveTextContent('mobilenetv3_small_100');
    expect(within(block).getByTestId('input-check-xray')).toHaveTextContent(xray);
    expect(within(block).getByTestId('input-check-not-xray').textContent).toMatch(notXray);
  });
});
