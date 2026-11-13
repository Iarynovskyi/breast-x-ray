/** Рівень впевненості стану (правило — `common/levels.ts`). */
export type Level = 'unlikely' | 'possible' | 'likely';

/** Один із 14 станів у відповіді сервісу моделі (поля як у /v1/analyze-dicom). */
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
  severity: string; // warning | severe
  message: string;
}

export interface RemovedSentence {
  sentence: string;
  reason: string;
  classes: string[];
}

export interface Triage {
  score: number;
  threshold: number;
  decision: 'review' | 'deferrable';
  target_sensitivity: number;
}
