import {
  classAccuracy,
  classQuality,
  LOW_ACCURACY_AUROC,
  lowAccuracyClasses,
  MIN_RADIOLOGIST_POSITIVES,
} from './model-quality';

const CARD = {
  metrics: {
    nih_test: { macro_auroc_10_classes: 0.788, classes: ['Atelectasis'] },
    test_per_class_auroc: {
      Atelectasis: 0.7859,
      'Enlarged Cardiomediastinum': 0.56,
      'Lung Opacity': 0.6406,
      Pneumonia: 0.7237,
      Pneumothorax: 0.8577,
      Fracture: 0.782,
    },
  },
  radiologist_metrics: {
    chexpert_valid_radiologists: {
      per_class: {
        Atelectasis: { auroc: 0.8754, ci95: [0.825, 0.923], pos: 75 },
        'Enlarged Cardiomediastinum': { auroc: 0.8931, ci95: [0.8505, 0.9302], pos: 105 },
        'Lung Opacity': { auroc: 0.9128, ci95: [0.8734, 0.9471], pos: 117 },
      },
      pneumothorax_outside_macro: { auroc: 0.7861, ci95: [0.5, 0.9975], pos: 7 },
    },
    nih_test_external: { macro_auroc_10_classes: 0.788 },
  },
};

describe('«низька точність моделі»: AUROC з найчеснішого джерела', () => {
  it('мітки рентгенологів (≥ 10 знімків) -> NIH -> MIMIC test', () => {
    expect(LOW_ACCURACY_AUROC).toBe(0.75);
    expect(MIN_RADIOLOGIST_POSITIVES).toBe(10);
    const acc = classAccuracy(CARD)!;
    expect(acc['Lung Opacity']).toEqual({ auroc: 0.9128, source: 'chexpert_radiologists', positives: 117 });
    expect(acc['Enlarged Cardiomediastinum'].source).toBe('chexpert_radiologists');
    expect(acc.Pneumothorax).toEqual({ auroc: 0.8577, source: 'mimic_test', positives: null });
    expect(acc.Pneumonia).toEqual({ auroc: 0.7237, source: 'mimic_test', positives: null });
    expect(lowAccuracyClasses(acc)).toEqual(['Pneumonia']);
    expect(classQuality('Pneumonia', acc)).toEqual({
      auroc: 0.7237,
      auroc_source: 'mimic_test',
      low_accuracy: true,
    });
    expect(classQuality('Lung Opacity', acc).low_accuracy).toBe(false);
  });

  it('NIH по станах (якщо є в пакеті): перед MIMIC test, після рентгенологів', () => {
    const acc = classAccuracy({
      ...CARD,
      metrics: { ...CARD.metrics, nih_test: { per_class_auroc: { Pneumonia: 0.71, Atelectasis: 0.6 } } },
    })!;
    expect(acc.Pneumonia).toEqual({ auroc: 0.71, source: 'nih', positives: null });
    expect(acc.Atelectasis.source).toBe('chexpert_radiologists');
  });

  it('пакет без міток рентгенологів (run_059): MIMIC test; рівно 0.75 не низька', () => {
    const acc = classAccuracy({ metrics: { test_per_class_auroc: { 'Lung Opacity': 0.6898, X: 0.75 } } })!;
    expect(lowAccuracyClasses(acc)).toEqual(['Lung Opacity']);
    expect(classQuality('X', acc).low_accuracy).toBe(false);
  });

  it('без картки моделі або без метрики стану, без позначки', () => {
    expect(classAccuracy(null)).toBeNull();
    expect(classQuality('Edema', null)).toEqual({ auroc: null, auroc_source: null, low_accuracy: false });
    expect(lowAccuracyClasses(undefined)).toEqual([]);
  });
});
