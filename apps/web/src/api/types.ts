export type Risk = 'high' | 'mid' | 'low';
export type Level = 'unlikely' | 'possible' | 'likely';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed' | 'reviewed';

export interface Prediction {
  id: number;
  name_en: string;
  probability: number;
  threshold: number;
  is_detected: boolean;
  level: Level | null;
  risk_level?: Level | null;
  display_threshold?: number | null;
  prevalence?: number | null;
  relative?: number | null;
  affects_risk?: boolean;
  model_level?: Level | null;
  auroc?: number | null;
  auroc_source?: AccuracySource | null;
  low_accuracy?: boolean;
  level_note?: { pathologies: { name_en: string; probability: number; level: Level }[] } | null;
  covered_by?: string[];
}

export type AccuracySource = 'chexpert_radiologists' | 'nih' | 'mimic_test';

export interface InputWarning {
  code: string;
  severity: string;
  message: string;
  params?: Record<string, string>;
}

export interface Triage {
  score: number;
  threshold: number;
  decision: 'review' | 'deferrable';
  targetSensitivity?: number | null;
}

export interface Finding {
  name_en: string;
  level: Level;
  probability: number;
  critical?: boolean;
}

export interface StudyListItem {
  id: string;
  number: number;
  numberLabel: string;
  patientCode: string;
  receivedAt: string;
  studyDate: string | null;
  source: 'dicom' | 'manual';
  status: StudyStatus;
  risk: Risk | null;
  triage: Triage | null;
  findings: Finding[];
  findingsMore?: number;
  warningsCount: number;
  warnings: InputWarning[];
  reviewed: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  lock: { login: string; until: string } | null;
  unreliable: boolean;
  hasPrevious: boolean;
  viewPosition: string | null;
  viewCode: string;
}

export interface StudyList {
  items: StudyListItem[];
  total: number;
  page: number;
  pageSize: number;
  counts?: { main: number; unreliable: number; byRisk: { high: number; mid: number; low: number } | null };
}

export interface StudiesSummary {
  main: number;
  unreliable: number;
  byRisk: { high: number; mid: number; low: number } | null;
  pending: number;
  failed: number;
  last24h: number;
  reviewed24h: number;
  medianToReviewHighMin: number | null;
  medianToReviewHighCount: number;
}

export type DynamicsLabel = 'new' | 'increased' | 'decreased' | 'unchanged' | 'not_comparable';

export interface DynamicsRow {
  id: number;
  name_en: string;
  previous: number;
  current: number;
  delta: number;
  previousLevel: Level;
  currentLevel: Level;
  label: DynamicsLabel;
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
  templateLang?: 'en' | 'uk';
  confirmed: { login: string; at: string } | null;
  updated: { login: string; at: string } | null;
  lock: { login: string; until: string; mine: boolean } | null;
  editable: boolean;
  readOnlyReason: 'not_doctor' | 'confirmed' | 'analysis_running' | 'locked' | null;
  canUnconfirm: boolean;
  unconfirmUntil: string | null;
  pacsHeatmapClass?: number | null;
}

export interface StudyDetail extends StudyListItem {
  review: ReviewState | null;
  error: { code: string; detail: string } | null;
  analysis: {
    modelVersion: string;
    thresholdMethod: string;
    displayMethod?: string;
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
  summary: string | null;
  summaryNote?: string | null;
  riskReason?: RiskReason | null;
  demoTruth?: DemoTruth | null;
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

export interface RiskStateRef {
  name_en: string;
  probability: number;
  hidden: boolean;
}

export interface RiskReason {
  risk: Risk;
  deferrableScore: boolean;
  highProbability: number;
  criticalLikely: RiskStateRef[];
  strong: RiskStateRef[];
  criticalPossible: RiskStateRef[];
  likelyNonCritical: RiskStateRef[];
  generalStrong?: RiskStateRef[];
  hiddenPossible?: RiskStateRef[];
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
  user: { id: string; login: string; roles: Role[]; mustChangePassword: boolean; locale: 'en' | 'uk' };
  csrfToken: string;
  session: { idleExpiresAt: string; absoluteExpiresAt: string; idleTimeoutSec: number; warnSec: number };
}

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
  stageReason: WarningReason | null;
  warnings: InputWarning[];
  risk: Risk | null;
  viewPosition: string | null;
  viewCode: string;
  error: CodedError | null;
}

export interface CodedError {
  code: string;
  detail: string;
}

export interface WarningReason {
  code: string;
  severity: string;
  params: Record<string, string>;
  message: string;
}

export interface UploadItemResult {
  index: number;
  ok: boolean;
  upload: Upload | null;
  error: CodedError | null;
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
  byClass: { className: string; agree: number; total: number; share: number; low: boolean }[];
  settings: { thresholdMethod: string; triageTarget: number | null; studies: number }[];
}

export interface AdminUser {
  id: string;
  login: string;
  roles: Role[];
  locale?: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  createdAt: string;
}

export interface PreviousRun {
  run: string;
  auroc: number;
  delta: number;
  deltaCi95: [number, number] | null;
}

export interface RadiologistSet {
  macroAuroc: number;
  ci95: [number, number] | null;
  images: number | null;
  studies: number | null;
  patients: number | null;
  classes: string[];
  previous: PreviousRun | null;
  perClass: Record<
    string,
    { auroc: number; ci95: [number, number] | null; positives: number | null; outsideMacro?: boolean }
  >;
}

export interface TriagePoint {
  sensitivity: number;
  deferredShare: number | null;
  missedAbnormal: number | null;
}

export interface RadiologistMetrics {
  chexpert: RadiologistSet | null;
  mimic: RadiologistSet | null;
  nih: { macroAuroc10: number; images: number | null; previous: PreviousRun | null } | null;
  triageTest: {
    sens98: TriagePoint | null;
    sens95: TriagePoint | null;
    original?: { sens98: TriagePoint | null; sens95: TriagePoint | null } | null;
  } | null;
}

export interface Rate {
  rate: number;
  ci95: [number, number] | null;
  k: number | null;
  n: number | null;
}

export interface InputCheck {
  arch: string | null;
  threshold: number;
  softThreshold: number | null;
  xray: { hardClean: Rate | null; hardPhoto: Rate | null; softClean: Rate | null; softPhoto: Rate | null };
  notXray: Record<string, Rate>;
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
  radiologist?: RadiologistMetrics | null;
  inputCheck?: InputCheck | null;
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
  displayMethod: 'risk' | 'spec90';
  updatedAt: string | null;
  updatedBy: string | null;
  effective: { thresholdMethod: string; triageTarget: string };
  defaults: { thresholdMethod: string; triageTarget: string };
  usage: { thresholdMethod: string; triageTarget: number | null; displayMethod?: string; studies: number }[];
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
    resultsLang?: 'en' | 'uk';
    destination: string | null;
    lastExport: {
      at: string;
      kind: string;
      stored: boolean;
      forwardedAt: string | null;
      error: string | null;
    } | null;
    envKeys?: string[];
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
  from?: string;
  to?: string;
}

export type TruthOutcome = 'hit' | 'miss' | 'false_alarm' | 'negative';

export interface DemoTruth {
  file: string;
  labels: string[];
  unmapped: string[];
  rows: {
    name_en: string;
    truth: boolean;
    approximate?: boolean;
    level: Level;
    probability: number;
    outcome: TruthOutcome;
  }[];
  counts: { hit: number; miss: number; false_alarm: number; false_alarm_likely: number };
}
