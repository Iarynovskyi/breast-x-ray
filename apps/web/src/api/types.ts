/** Типи відповідей apps/api (див. Swagger /api/docs). */

export type Risk = 'high' | 'mid' | 'low';
export type Level = 'unlikely' | 'possible' | 'likely';
export type StudyStatus = 'received' | 'analyzing' | 'done' | 'unreliable' | 'failed';

export interface Prediction {
  id: number;
  name_en: string;
  name_uk: string;
  probability: number;
  threshold: number;
  is_detected: boolean;
  level: Level | null;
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
  hasPrevious: boolean;
  viewPosition: string | null;
}

export interface StudyList {
  items: StudyListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StudiesSummary {
  main: number;
  unreliable: number;
  byRisk: { high: number; mid: number; low: number };
  pending: number;
  failed: number;
  last24h: number;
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

export interface StudyDetail extends StudyListItem {
  error: string | null;
  analysis: {
    modelVersion: string;
    thresholdMethod: string;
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
  page: number;
  pageSize?: number;
}
