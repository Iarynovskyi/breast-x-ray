import { classQuality, LOW_ACCURACY_AUROC, lowAccuracyClasses } from './model-quality';

// test AUROC з model_card.json пакета run_059 (частина)
const CARD = {
  'Lung Opacity': 0.6898,
  Pneumonia: 0.7333,
  'Enlarged Cardiomediastinum': 0.7224,
  Edema: 0.8926,
  X: 0.75,
};

describe('позначка «низька точність моделі»', () => {
  it('стани з test AUROC < 0.75 (межа 0.75 — не низька)', () => {
    expect(LOW_ACCURACY_AUROC).toBe(0.75);
    expect(lowAccuracyClasses(CARD)).toEqual(['Enlarged Cardiomediastinum', 'Lung Opacity', 'Pneumonia']);
    expect(classQuality('Lung Opacity', CARD)).toEqual({ test_auroc: 0.6898, low_accuracy: true });
    expect(classQuality('X', CARD).low_accuracy).toBe(false);
    expect(classQuality('Edema', CARD).low_accuracy).toBe(false);
  });

  it('без картки моделі або без метрики стану — без позначки', () => {
    expect(classQuality('Edema', null)).toEqual({ test_auroc: null, low_accuracy: false });
    expect(classQuality('Fracture', CARD)).toEqual({ test_auroc: null, low_accuracy: false });
    expect(lowAccuracyClasses(undefined)).toEqual([]);
  });
});
