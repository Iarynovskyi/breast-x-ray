import type { Me, Prediction, ReviewState, StudiesSummary, StudyDetail, StudyListItem } from '../api/types';

export function me(over: Partial<Me['user']> = {}): Me {
  const t = Date.now();
  return {
    user: {
      id: 'u1',
      login: 'radiolog1',
      roles: ['doctor'],
      rolesUk: ['лікар'],
      mustChangePassword: false,
      ...over,
    },
    csrfToken: 'csrf-test-token',
    session: {
      idleExpiresAt: new Date(t + 30 * 60_000).toISOString(),
      absoluteExpiresAt: new Date(t + 12 * 3_600_000).toISOString(),
      idleTimeoutSec: 1800,
      warnSec: 120,
    },
  };
}

const NAMES: [string, string][] = [
  ['Atelectasis', 'Ателектаз'],
  ['Cardiomegaly', 'Кардіомегалія'],
  ['Consolidation', 'Консолідація'],
  ['Edema', 'Набряк легень'],
  ['Enlarged Cardiomediastinum', 'Розширення середостіння'],
  ['Fracture', 'Перелом'],
  ['Lung Lesion', 'Ураження легень'],
  ['Lung Opacity', 'Затемнення в легенях'],
  ['No Finding', 'Без патологій'],
  ['Pleural Effusion', 'Плевральний випіт'],
  ['Pleural Other', 'Інші плевральні патології'],
  ['Pneumonia', 'Пневмонія'],
  ['Pneumothorax', 'Пневмоторакс'],
  ['Support Devices', 'Медичні пристрої'],
];

export function predictions(over: Record<string, number> = {}): Prediction[] {
  return NAMES.map(([en, uk], id) => {
    const p = over[en] ?? 0.05;
    const level = p > 0.8 ? 'likely' : p > 0.5 ? 'possible' : 'unlikely';
    return { id, name_en: en, name_uk: uk, probability: p, threshold: 0.5, is_detected: p > 0.5, level };
  });
}

export function item(over: Partial<StudyListItem> = {}): StudyListItem {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    number: 6,
    numberLabel: '№0006',
    patientCode: 'П-0003',
    receivedAt: new Date().toISOString(),
    studyDate: null,
    source: 'dicom',
    sourceLabel: 'Апарат',
    status: 'done',
    statusLabel: 'Новий',
    risk: 'high',
    riskLabel: 'Першочергово',
    triage: { score: 0.96, threshold: 0.77, decision: 'review', targetSensitivity: 0.95 },
    findings: [{ name_uk: 'Пневмоторакс', name_en: 'Pneumothorax', level: 'likely', probability: 0.86 }],
    warningsCount: 0,
    warnings: [],
    reviewed: false,
    reviewedAt: null,
    reviewedBy: null,
    lock: null,
    unreliable: false,
    hasPrevious: true,
    viewPosition: 'PA',
    viewLabel: 'PA',
    ...over,
  };
}

export const summary: StudiesSummary = {
  main: 3,
  unreliable: 1,
  byRisk: { high: 1, mid: 1, low: 1 },
  pending: 1,
  failed: 0,
  last24h: 4,
  reviewed24h: 2,
  medianToReviewHighMin: 7.4,
  medianToReviewHighCount: 2,
};

export function review(over: Partial<ReviewState> = {}): ReviewState {
  return {
    studyId: '11111111-1111-4111-8111-111111111111',
    verdicts: [],
    conclusion: null,
    conclusionTemplate: 'Ймовірні ознаки: пневмоторакс.\nВисновок сформовано автоматично.',
    confirmed: null,
    updated: null,
    lock: { login: 'radiolog1', until: new Date(Date.now() + 600_000).toISOString(), mine: true },
    editable: true,
    readOnlyReason: null,
    canUnconfirm: false,
    unconfirmUntil: null,
    ...over,
  };
}

export function detail(over: Partial<StudyDetail> = {}): StudyDetail {
  const preds = predictions({
    Pneumothorax: 0.86,
    Atelectasis: 0.66,
    'Support Devices': 0.93,
    Cardiomegaly: 0.08,
  });
  return {
    ...item(),
    review: review(),
    error: null,
    analysis: {
      modelVersion: 'run_test · 01234567',
      thresholdMethod: 'f1',
      processingMs: 400,
      createdAt: new Date().toISOString(),
      predictions: preds,
      triage: { score: 0.96, threshold: 0.77, decision: 'review', targetSensitivity: 0.95 },
      inputWarnings: [],
      unreliable: false,
      oodScore: 0.1,
      image: { width: 1024, height: 1024 },
      viewPosition: 'PA',
      dicom: {},
    },
    summaryUk: 'Ймовірні ознаки: пневмоторакс.\nВисновок сформовано автоматично.',
    reportEn: {
      text: 'Small left apical pneumothorax.\nNo pneumothorax.',
      sentences: ['Small left apical pneumothorax.', 'No pneumothorax.'],
      flaggedSentences: [
        {
          index: 1,
          sentence: 'No pneumothorax.',
          classes: ['Pneumothorax'],
          classesUk: ['Пневмоторакс'],
          reason: 'contradicts_likely',
        },
      ],
      removedSentences: [],
      note: 'Згенеровано моделлю, потребує перевірки',
    },
    previous: {
      id: '22222222-2222-4222-8222-222222222222',
      number: 3,
      numberLabel: '№0003',
      receivedAt: new Date().toISOString(),
      studyDate: null,
      status: 'done',
      risk: 'high',
    },
    dynamics: {
      previousUnreliable: false,
      warning: 'Різні проєкції (AP/PA): порівняння розміру серця і середостіння некоректне',
      previousView: 'AP',
      currentView: 'PA',
      rows: [
        {
          id: 0,
          name_en: 'Atelectasis',
          name_uk: 'Ателектаз',
          previous: 0.47,
          current: 0.66,
          delta: 0.19,
          previousLevel: 'unlikely',
          currentLevel: 'possible',
          label: 'increased',
          labelUk: 'посилилось',
        },
        {
          id: 1,
          name_en: 'Cardiomegaly',
          name_uk: 'Кардіомегалія',
          previous: 0.12,
          current: 0.08,
          delta: -0.04,
          previousLevel: 'unlikely',
          currentLevel: 'unlikely',
          label: 'not_comparable',
          labelUk: 'не порівнюється',
        },
      ],
    },
    ...over,
  };
}
