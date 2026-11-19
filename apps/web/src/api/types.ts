/** Типи відповідей apps/api (див. Swagger /api/docs). */

export type Risk = 'high' | 'mid' | 'low';
export type Level = 'unlikely' | 'possible' | 'likely';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed' | 'reviewed';

export interface Prediction {
  id: number;
  name_en: string;
  name_uk: string;
  probability: number;
  threshold: number;
  is_detected: boolean;
  /** рівень за правилом API (≥ 50 % — «ймовірно», від порогу до 50 % — «можливо») */
  level: Level | null;
  /** рівень сервісу моделі (довідково, не показується) */
  model_level?: Level | null;
  /** AUROC стану на тестовій вибірці (картка моделі) */
  test_auroc?: number | null;
  /** test AUROC < 0.75 — позначка «низька точність моделі» */
  low_accuracy?: boolean;
  /** «Без патологій» обмежено «можливо»: чому (з api, common/levels.ts), напр. «… можливу патологію: перелом (21 %).» */
  level_note?: string | null;
}

export interface InputWarning {
  code: string;
  severity: string;
  message: string;
}

export interface Triage {
  score: number;
  threshold: number;
  decision: 'review' | 'deferrable';
  targetSensitivity?: number | null;
}

export interface Finding {
  name_uk: string;
  name_en: string;
  level: Level;
  probability: number;
}

export interface StudyListItem {
  id: string;
  number: number;
  numberLabel: string;
  patientCode: string;
  receivedAt: string;
  studyDate: string | null;
  source: 'dicom' | 'manual';
  sourceLabel: string;
  status: StudyStatus;
  statusLabel: string;
  risk: Risk | null;
  riskLabel: string | null;
  triage: Triage | null;
  findings: Finding[];
  warningsCount: number;
  warnings: InputWarning[];
  reviewed: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  /** «В роботі»: хто з лікарів відкрив картку і до коли (м’яке блокування). */
  lock: { login: string; until: string } | null;
  unreliable: boolean;
  hasPrevious: boolean;
  viewPosition: string | null;
  /** Підпис проєкції з api: «PA», «AP», «фронтальна (авто)», «проєкція не визначена». */
  viewLabel: string;
}

export interface StudyList {
  items: StudyListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** лічильники вкладок і фільтрів з урахуванням пошуку */
  counts?: { main: number; unreliable: number; byRisk: { high: number; mid: number; low: number } | null };
}

export interface StudiesSummary {
  main: number;
  unreliable: number;
  /** null — для ролей без «лікаря» (результати моделі приховано). */
  byRisk: { high: number; mid: number; low: number } | null;
  pending: number;
  failed: number;
  last24h: number;
  reviewed24h: number;
  /** Медіана хвилин від надходження до підтвердження (першочергові за 24 год); null — немає даних. */
  medianToReviewHighMin: number | null;
  medianToReviewHighCount: number;
}

export type DynamicsLabel = 'new' | 'increased' | 'decreased' | 'unchanged' | 'not_comparable';

export interface DynamicsRow {
  id: number;
  name_en: string;
  name_uk: string;
  previous: number;
  current: number;
  delta: number;
  previousLevel: Level;
  currentLevel: Level;
  label: DynamicsLabel;
  labelUk: string;
}

export interface Dynamics {
  previousUnreliable: boolean;
  warning: string | null;
  previousView: string | null;
  currentView: string | null;
  rows: DynamicsRow[];
}

export interface FlaggedSentence {
  index: number;
  sentence: string;
  classes: string[];
  classesUk: string[];
  reason: string;
}

export interface RemovedSentence {
  sentence: string;
  reason: string;
  classes?: string[];
}

export type VerdictValue = 'agree' | 'disagree';

export interface Verdict {
  classId: number;
  className: string;
  verdict: VerdictValue;
  comment: string | null;
}

export interface ReviewState {
  studyId: string;
  verdicts: Verdict[];
  conclusion: string | null;
  conclusionTemplate: string | null;
  confirmed: { login: string; at: string } | null;
  updated: { login: string; at: string } | null;
  lock: { login: string; until: string; mine: boolean } | null;
  editable: boolean;
  readOnlyReason: string | null;
  canUnconfirm: boolean;
  unconfirmUntil: string | null;
  /** Стан для теплової карти в PACS (вибір лікаря); null — найімовірніший. */
  pacsHeatmapClass?: number | null;
}

export interface StudyDetail extends StudyListItem {
  review: ReviewState | null;
  error: string | null;
  analysis: {
    modelVersion: string;
    thresholdMethod: string;
    lowAccuracyHint?: string;
    /** правило «Без патологій» не вище «можливо» одним реченням (легенда рівнів) */
    noFindingRule?: string;
    processingMs: number;
    createdAt: string;
    predictions: Prediction[];
    triage: Triage | null;
    inputWarnings: InputWarning[];
    unreliable: boolean;
    oodScore: number | null;
    image: { width: number; height: number };
    viewPosition: string | null;
    dicom: Record<string, unknown>;
  } | null;
  summaryUk: string | null;
  /** Службове речення про автоматичний шаблон — окрема примітка, не частина висновку. */
  summaryNote?: string | null;
  /** чому такий ризик (api, analysis/risk.ts) */
  riskReason?: string | null;
  /** демо: мітки NIH проти рівнів моделі (лише з DEMO_SHOW_TRUTH=true) */
  demoTruth?: DemoTruth | null;
  /** Після підтвердження надійшли нові знімки (фаза 3). */
  newImagesAfterReview?: { count: number; at: string } | null;
  analysisHistory?: {
    createdAt: string;
    reason: string;
    viewPosition: string | null;
    modelVersion: string;
    current: boolean;
  }[];
  pacsExports?: {
    version: number;
    kind: 'ai' | 'confirmed' | 'revoked';
    kindLabel: string;
    createdAt: string;
    stored: boolean;
    forwardedAt: string | null;
    error: string | null;
  }[];
  reportEn: {
    text: string;
    sentences: string[];
    flaggedSentences: FlaggedSentence[];
    removedSentences: RemovedSentence[];
    note: string;
  } | null;
  previous: {
    id: string;
    number: number;
    numberLabel: string;
    receivedAt: string;
    studyDate: string | null;
    status: StudyStatus;
    risk: Risk | null;
  } | null;
  dynamics: Dynamics | null;
}

export interface HealthCheck {
  ok: boolean;
  error?: string;
  [k: string]: unknown;
}

export interface Health {
  status: 'ok' | 'degraded';
  db: HealthCheck;
  redis: HealthCheck;
  orthanc: HealthCheck & { aet?: string; dicomPort?: number; version?: string };
  inference: HealthCheck & { modelVersion?: string; thresholdMethod?: string; triageTarget?: number };
}

export interface StudiesQuery {
  queue: 'main' | 'unreliable';
  risk?: Risk;
  search?: string;
  hideReviewed?: boolean;
  page: number;
  pageSize?: number;
}

export type Role = 'doctor' | 'technician' | 'admin';

export interface Me {
  user: { id: string; login: string; roles: Role[]; rolesUk: string[]; mustChangePassword: boolean };
  csrfToken: string;
  session: { idleExpiresAt: string; absoluteExpiresAt: string; idleTimeoutSec: number; warnSec: number };
}

// ------------------------------------------------------------------ фаза 3: ручне завантаження
export type UploadStage = 'uploaded' | 'analyzing' | 'done' | 'unreliable' | 'failed' | 'reviewed' | 'error';

export interface Upload {
  id: string;
  createdAt: string;
  kind: 'dicom' | 'jpeg' | 'png';
  kindLabel: string;
  device: 'desktop' | 'mobile';
  sizeBytes: number;
  patientCode: string;
  studyId: string | null;
  numberLabel: string | null;
  stage: UploadStage;
  stageLabel: string;
  /** Причина окремо від стану: ненадійний знімок, помилка завантаження. */
  stageReason: string | null;
  warnings: InputWarning[];
  /** Лише для лікаря. */
  risk: Risk | null;
  riskLabel: string | null;
  viewPosition: string | null;
  viewLabel: string;
  error: string | null;
}

export interface UploadItemResult {
  index: number;
  ok: boolean;
  upload: Upload | null;
  error: string | null;
}

export interface PatientConflict {
  code: 'PATIENT_CONFLICT';
  message: string;
  selectedCode: string;
  conflicts: { index: number; filePatientCode: string | null; canUseSelected: boolean }[];
}

export interface UploadConfig {
  mobileUrl: string;
  mobileReachable: boolean;
  https: boolean;
  maxUploadMb: number;
  resultsToPacs: 'off' | 'ai' | 'confirmed';
}

export interface PatientOption {
  code: string;
  studies: number;
  lastStudyAt: string | null;
}

// ------------------------------------------------------------------ фаза 4: статистика й адміністрування
export interface Stats {
  period: { from: string; to: string; days: number; timeZone: string };
  studies: { total: number; dicom: number; manual: number };
  medianToReview: { allMin: number | null; allCount: number; highMin: number | null; highCount: number };
  deferrable: {
    analyzed: number;
    deferrable: number;
    share: number | null;
    reviewed: number;
    pathological: number;
    pathologicalStudies: string[];
  };
  agreement: { agree: number; total: number; share: number | null };
  byDay: { date: string; high: number; mid: number; low: number; other: number }[];
  byClass: { className: string; nameUk: string; agree: number; total: number; share: number; low: boolean }[];
  settings: { thresholdMethod: string; triageTarget: number | null; studies: number }[];
}

export interface AdminUser {
  id: string;
  login: string;
  roles: Role[];
  rolesUk: string[];
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  createdAt: string;
}

export interface ModelCard {
  available: boolean;
  error?: string;
  inferenceVersion?: string | null;
  device?: string | null;
  classifier?: {
    run: string | null;
    arch: string | null;
    paramsM: number | null;
    weightsMd5: string | null;
    promotedAt: string | null;
  };
  nlp?: { decoder: string | null; loaded: boolean | null };
  metrics?: {
    valMacroAuroc: number | null;
    valImages: number | null;
    testMacroAuroc: number | null;
    testImages: number | null;
    nihMacroAuroc10: number | null;
    nihImages: number | null;
  };
  guardVersion?: number | null;
  runtimeInSync?: boolean | null;
  defaults?: { thresholdMethod: string; triageTarget: string };
  thresholdMethods?: string[];
  triagePoints?: Record<string, { sensitivity?: number; specificity?: number; deferred_share?: number }>;
  licenseNote?: string | null;
}

export interface AnalysisSettingsState {
  thresholdMethod: string | null;
  triageTarget: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  effective: { thresholdMethod: string; triageTarget: string };
  defaults: { thresholdMethod: string; triageTarget: string };
  usage: { thresholdMethod: string; triageTarget: number | null; studies: number }[];
}

type Check<T> = ({ ok: true } & T) | { ok: false; error: string };
export interface Connections {
  orthanc: Check<{ version: string; aet: string; dicomPort: number }>;
  inference: Check<{ version: string | null; device: string | null }>;
  redis: Check<{ analysisQueue: Record<string, number>; resultsQueue: Record<string, number> }>;
  db: Check<object>;
  lastStudy: { numberLabel: string; receivedAt: string; source: string } | null;
  lastDeviceStudy: { numberLabel: string; receivedAt: string; source: string } | null;
  publicUrl: string;
  pacs: {
    resultsToPacs: 'off' | 'ai' | 'confirmed';
    destination: string | null;
    lastExport: {
      at: string;
      kind: string;
      stored: boolean;
      forwardedAt: string | null;
      error: string | null;
    } | null;
    note: string;
  };
}

export interface AuditItem {
  id: string;
  at: string;
  userId: string | null;
  login: string | null;
  action: string;
  objectType: string | null;
  objectId: string | null;
  details: Record<string, unknown>;
  ip: string | null;
}

export interface AuditPage {
  items: AuditItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AuditFilters {
  login?: string;
  action?: string;
  study?: string;
  from?: string; // YYYY-MM-DD
  to?: string;
}

export type TruthOutcome = 'hit' | 'miss' | 'false_alarm' | 'negative';

export interface DemoTruth {
  file: string;
  labels: string[];
  unmapped: string[];
  rows: {
    name_en: string;
    name_uk: string;
    truth: boolean;
    level: Level;
    probability: number;
    outcome: TruthOutcome;
  }[];
  counts: { hit: number; miss: number; false_alarm: number; false_alarm_likely: number };
}
