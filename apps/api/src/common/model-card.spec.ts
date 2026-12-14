import { inputCheck, radiologistMetrics } from './model-card';

const CARD = {
  classifier: { run: 'run_062_convnext_small_photoaug_chexbert' },
  radiologist_metrics: {
    note: 'довідка',
    chexpert_valid_radiologists: {
      n_images: 202,
      n_patients: 200,
      classes: ['Atelectasis', 'Cardiomegaly'],
      macro_auroc: 0.9005,
      macro_ci95: [0.8832, 0.9172],
      paired_vs_run_059: { run_062: 0.9005, run_059: 0.8675, delta: 0.033, delta_ci95: [0.0217, 0.0442] },
      per_class: { Atelectasis: { auroc: 0.8754, ci95: [0.825, 0.923], pos: 75 } },
      pneumothorax_outside_macro: { auroc: 0.7861, ci95: [0.5, 0.9975], pos: 7 },
    },
    mimic_test_set_labeled_radiologists: {
      n_studies: 46,
      n_images: 51,
      n_patients: 27,
      classes: ['Atelectasis'],
      macro_auroc_masked_parents: 0.8229,
      macro_ci95: [0.7663, 0.8734],
      macro_auroc_unmasked: 0.813,
      paired_vs_run_059: { run_062: 0.8229, run_059: 0.8145, delta: 0.0084, delta_ci95: [-0.0306, 0.0389] },
      per_class: {},
    },
    nih_test_external: {
      macro_auroc_10_classes: 0.788,
      paired_vs_run_059: { run_062: 0.788, run_059: 0.7852, delta: 0.0028, delta_ci95: [0.0013, 0.0045] },
      n_images: 25596,
    },
    triage_mimic_test_original_labels: {
      note: 'довідка',
      sens_98: {
        run_062: { threshold: 0.5982, sensitivity: 0.9833, deferred_share_all: 0.0404, missed_abnormal: 78 },
        run_059: { threshold: 0.6062, sensitivity: 0.9822, deferred_share_all: 0.0446, missed_abnormal: 83 },
      },
      sens_95: {
        run_062: { threshold: 0.7491, sensitivity: 0.9535, deferred_share_all: 0.0863, missed_abnormal: 217 },
        run_059: { threshold: 0.7657, sensitivity: 0.9508, deferred_share_all: 0.0908, missed_abnormal: 230 },
      },
    },
  },
};

const TRIAGE_TEST = {
  '0.98': { sensitivity: 0.9852, specificity: 0.2506, deferred_share: 0.0404, missed_abnormal: 67 },
  '0.95': { sensitivity: 0.9596, specificity: 0.4414, deferred_share: 0.0863, missed_abnormal: 183 },
};
const BY_LABELS = {
  chexbert: TRIAGE_TEST,
  original: {
    '0.98': { sensitivity: 0.9833, deferred_share: 0.0404, missed_abnormal: 78 },
    '0.95': { sensitivity: 0.9535, deferred_share: 0.0863, missed_abnormal: 217 },
  },
};

describe('метрики на мітках рентгенологів (model_card.json)', () => {
  it('CheXpert, MIMIC, NIH і сортування на test: для поточної версії; попередня: з парного порівняння', () => {
    const r = radiologistMetrics(CARD, TRIAGE_TEST, BY_LABELS)!;
    expect(r.chexpert).toEqual({
      macroAuroc: 0.9005,
      ci95: [0.8832, 0.9172],
      images: 202,
      studies: null,
      patients: 200,
      classes: ['Atelectasis', 'Cardiomegaly'],
      previous: { run: 'run_059', auroc: 0.8675, delta: 0.033, deltaCi95: [0.0217, 0.0442] },
      perClass: {
        Atelectasis: { auroc: 0.8754, ci95: [0.825, 0.923], positives: 75 },
        Pneumothorax: { auroc: 0.7861, ci95: [0.5, 0.9975], positives: 7, outsideMacro: true },
      },
    });
    expect(r.mimic).toMatchObject({
      macroAuroc: 0.8229,
      studies: 46,
      patients: 27,
      previous: { delta: 0.0084 },
    });
    expect(r.mimic!.previous!.deltaCi95).toEqual([-0.0306, 0.0389]);
    expect(r.nih).toEqual({
      macroAuroc10: 0.788,
      images: 25596,
      previous: { run: 'run_059', auroc: 0.7852, delta: 0.0028, deltaCi95: [0.0013, 0.0045] },
    });
    expect(r.triageTest).toEqual({
      sens98: { sensitivity: 0.9852, deferredShare: 0.0404, missedAbnormal: 67 },
      sens95: { sensitivity: 0.9596, deferredShare: 0.0863, missedAbnormal: 183 },
      original: {
        sens98: { sensitivity: 0.9833, deferredShare: 0.0404, missedAbnormal: 78 },
        sens95: { sensitivity: 0.9535, deferredShare: 0.0863, missedAbnormal: 217 },
      },
    });
    expect(radiologistMetrics(CARD, TRIAGE_TEST)!.triageTest!.original).toBeNull();
    expect(radiologistMetrics(CARD)!.triageTest).toBeNull();
  });

  it('пакет без radiologist_metrics (run_059): null', () => {
    expect(radiologistMetrics({ classifier: { run: 'run_059' }, metrics: {} })).toBeNull();
    expect(radiologistMetrics(null)).toBeNull();
  });

  it('неповні дані: відсутні частини null, без винятків', () => {
    const r = radiologistMetrics({
      classifier: { run: 'run_x' },
      radiologist_metrics: { chexpert_valid_radiologists: { macro_auroc: 0.9 }, nih_test_external: {} },
    })!;
    expect(r.chexpert).toMatchObject({ macroAuroc: 0.9, ci95: null, previous: null, perClass: {} });
    expect(r.mimic).toBeNull();
    expect(r.nih).toBeNull();
    expect(r.triageTest).toBeNull();
  });
});

describe('перевірка входу «рентгенограма чи ні» (xray_gate_eval)', () => {
  const card = {
    xray_gate_eval: {
      test: {
        hard: {
          'pos/nih_eval/clean': { rate: 0.0011, ci95: [0.0006, 0.0018], k: 13, n: 12185 },
          'pos/nih_eval/photo': { rate: 0.0046, ci95: [0.0035, 0.006], k: 56, n: 12185 },
          'neg/lfw_test': { rate: 1.0, ci95: [0.9981, 1.0], k: 2006, n: 2006 },
          'neg/documents_test_gray': { rate: 1.0, ci95: [0.9968, 1.0], k: 1200, n: 1200 },
        },
        soft: { 'pos/nih_eval/photo': { rate: 0.0274, ci95: [0.0247, 0.0305], k: 334, n: 12185 } },
      },
    },
  };
  const gate = { threshold: 0.042, soft_threshold: 0.00001, input_size: 224, arch: 'mobilenetv3_small_100' };

  it('пороги з сервісу, частки з картки (test)', () => {
    const c = inputCheck(card, gate)!;
    expect(c).toMatchObject({ arch: 'mobilenetv3_small_100', threshold: 0.042, softThreshold: 0.00001 });
    expect(c.xray.hardClean).toEqual({ rate: 0.0011, ci95: [0.0006, 0.0018], k: 13, n: 12185 });
    expect(c.xray.softPhoto!.rate).toBe(0.0274);
    expect(c.xray.softClean).toBeNull();
    expect(Object.keys(c.notXray)).toEqual(['lfw_test', 'documents_test_gray']);
  });

  it('сервіс без xray_gate (пакет run_059): блоку немає; картка без оцінки, лише пороги', () => {
    expect(inputCheck(card, null)).toBeNull();
    expect(inputCheck({}, gate)).toMatchObject({ threshold: 0.042, notXray: {}, xray: { hardClean: null } });
  });
});
