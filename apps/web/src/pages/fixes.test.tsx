/** Виправлення після ручної перевірки: «низька точність моделі», панель «Мітки NIH (демо)», правило рівнів. */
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

const HINT = 'Низька точність моделі для цього стану (AUROC на тестовій вибірці нижче 0,75): перевірка.';

function withQuality(d: StudyDetail): StudyDetail {
  const preds = predictions({ 'Lung Opacity': 0.6, 'Pleural Effusion': 0.9 }).map((p) => ({
    ...p,
    low_accuracy: p.name_en === 'Lung Opacity',
    test_auroc: p.name_en === 'Lung Opacity' ? 0.6898 : 0.89,
  }));
  return { ...d, analysis: { ...d.analysis!, predictions: preds, lowAccuracyHint: HINT } };
}

describe('картка: позначка «низька точність моделі»', () => {
  it('лише для станів з low_accuracy, з підказкою для читача екрана', async () => {
    renderStudy(withQuality(detail()));
    const list = await screen.findByRole('region', { name: 'Стани' });
    const marks = within(list).getAllByTestId('low-accuracy');
    expect(marks).toHaveLength(1);
    expect(within(list).getByTestId(`condition-${7}`)).toContainElement(marks[0]); // Lung Opacity — id 7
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
      name_uk: 'Ателектаз',
      truth: false,
      level: 'unlikely',
      probability: 0.1,
      outcome: 'negative',
    },
    {
      name_en: 'Pleural Effusion',
      name_uk: 'Плевральний випіт',
      truth: true,
      level: 'likely',
      probability: 0.9,
      outcome: 'hit',
    },
    {
      name_en: 'Pneumothorax',
      name_uk: 'Пневмоторакс',
      truth: false,
      level: 'possible',
      probability: 0.3,
      outcome: 'false_alarm',
    },
    {
      name_en: 'Edema',
      name_uk: 'Набряк легень',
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
    expect(within(panel).getByText('Плевральний випіт: модель — ймовірно, NIH — є')).toBeInTheDocument();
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
        levelRule: '«Ймовірно» — калібрована ймовірність не менше 50 %; тест.',
        lowAccuracy: { auroc: 0.75, hint: HINT, classes: ['Lung Opacity', 'Pneumonia'] },
        model: null,
      },
    });
    renderUi(<AboutPage />);
    expect(await screen.findByTestId('about-level-rule')).toHaveTextContent(
      'Рівні станів. «Ймовірно» — калібрована ймовірність не менше 50 %; тест. «Першочергово» — лише за патологією',
    );
    expect(screen.getByTestId('about-low-accuracy')).toHaveTextContent(
      'Низька точність моделі (AUROC на тестовій вибірці нижче 0,75): затемнення в легенях, пневмонія.',
    );
  });
});
