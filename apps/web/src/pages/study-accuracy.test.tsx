import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';

import type { DemoTruth, StudyDetail } from '../api/types';
import { detail, predictions } from '../test/fixtures';
import { mockFetch, renderUi } from '../test/render';
import { AboutPage } from './AboutPage';
import { StudyPage } from './StudyPage';

function renderStudy(d: StudyDetail) {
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

const HINT =
  'Низька точність моделі для цього стану: AUROC 0,72 (MIMIC-CXR test, автоматичні мітки з текстів звітів) нижче 0,75, модель часто помиляється; оцінюйте за знімком, а не за рівнем.';

function withQuality(d: StudyDetail): StudyDetail {
  const preds = predictions({ Pneumonia: 0.85, 'Pleural Effusion': 0.9 }).map((p) => ({
    ...p,
    low_accuracy: p.name_en === 'Pneumonia',
    auroc: p.name_en === 'Pneumonia' ? 0.7237 : 0.89,
    auroc_source: p.name_en === 'Pneumonia' ? ('mimic_test' as const) : ('chexpert_radiologists' as const),
  }));
  return { ...d, analysis: { ...d.analysis!, predictions: preds } };
}

describe('картка: позначка «низька точність моделі»', () => {
  it('лише для станів з low_accuracy, з підказкою для читача екрана', async () => {
    renderStudy(withQuality(detail()));
    const list = await screen.findByRole('region', { name: 'Стани' });
    const marks = within(list).getAllByTestId('low-accuracy');
    expect(marks).toHaveLength(1);
    expect(within(list).getByTestId(`condition-${11}`)).toContainElement(marks[0]);
    expect(marks[0]).toHaveTextContent('низька точність');
    expect(marks[0]).toHaveTextContent(HINT);
  });
});

const truth: DemoTruth = {
  file: '00012345_002.png',
  labels: ['Effusion', 'Infiltration'],
  unmapped: ['Infiltration'],
  rows: [
    {
      name_en: 'Atelectasis',
      truth: false,
      level: 'unlikely',
      probability: 0.1,
      outcome: 'negative',
    },
    {
      name_en: 'Pleural Effusion',
      truth: true,
      level: 'likely',
      probability: 0.9,
      outcome: 'hit',
    },
    {
      name_en: 'Pneumothorax',
      truth: false,
      level: 'possible',
      probability: 0.3,
      outcome: 'false_alarm',
    },
    {
      name_en: 'Edema',
      truth: true,
      level: 'unlikely',
      probability: 0.1,
      outcome: 'miss',
    },
  ],
  counts: { hit: 1, miss: 1, false_alarm: 1, false_alarm_likely: 0 },
};

describe('картка: «Мітки NIH (демо)»', () => {
  it('без demoTruth (DEMO_SHOW_TRUTH вимкнено) панелі немає', async () => {
    renderStudy(detail());
    await screen.findByRole('region', { name: 'Стани' });
    expect(screen.queryByTestId('demo-truth')).not.toBeInTheDocument();
  });

  it('з demoTruth: мітки NIH, влучання / пропуск / хибна тривога, без «негативних» рядків', async () => {
    renderStudy({ ...detail(), demoTruth: truth });
    const panel = await screen.findByRole('region', { name: 'Мітки NIH (демо)' });
    expect(panel).toHaveTextContent('00012345_002.png');
    expect(panel).toHaveTextContent('NIH: Effusion, Infiltration');
    expect(panel).toHaveTextContent('поза станами моделі: Infiltration');
    expect(within(panel).getByText('Плевральний випіт: модель: ймовірно, NIH: є')).toBeInTheDocument();
    expect(within(panel).getByText('влучання')).toBeInTheDocument();
    expect(within(panel).getByText('пропуск')).toBeInTheDocument();
    expect(within(panel).getByText('хибна тривога')).toBeInTheDocument();
    expect(panel).not.toHaveTextContent('Ателектаз');
  });
});

describe('«Про систему»: правило рівнів і низька точність', () => {
  it('показує правило з API і стани з низькою точністю', async () => {
    mockFetch({
      '/api/about': {
        version: '0.1.0',
        facility: 'Лікарня',
        rules: {
          level: { likelyMin: 0.5, displayMethod: 'risk', noFindingCapped: true },
          risk: { critical: ['Pneumothorax'], highProbability: 0.7, nonPathology: ['No Finding'] },
        },
        lowAccuracy: {
          auroc: 0.75,
          minPositives: 10,
          classes: ['Pneumonia'],
          perClass: {
            Pneumonia: { auroc: 0.7237, source: 'mimic_test', positives: null },
            'Lung Opacity': { auroc: 0.9128, source: 'chexpert_radiologists', positives: 117 },
          },
        },
        model: null,
      },
    });
    renderUi(<AboutPage />);
    expect(await screen.findByTestId('about-level-rule')).toHaveTextContent(
      'Рівні станів. «Ймовірно»: калібрована ймовірність не менше 50%',
    );
    expect(screen.getByTestId('about-level-rule')).not.toHaveTextContent('Поріг показу');
    expect(screen.getByTestId('about-low-accuracy')).toHaveTextContent(
      'Низька точність моделі (AUROC нижче 0,75): пневмонія: 0,72, MIMIC-CXR test, автоматичні мітки з текстів звітів.',
    );
    expect(screen.getByTestId('about-accuracy-sources')).toHaveTextContent(
      'мітки рентгенологів CheXpert, якщо зі станом щонайменше 10 знімків; інакше NIH; інакше MIMIC-CXR test',
    );
  });
});
