import type { InputWarning } from './types';

/**
 * Підпис проєкції для списку, картки, PDF і SR — одне правило для всіх.
 *
 * Проєкція береться з DICOM (ViewPosition апарата) або з вибору при ручному завантаженні (PA / AP). Якщо при
 * завантаженні вибрано «визначити автоматично» (або апарат не записав ViewPosition), PA від AP система не
 * відрізняє: детектор проєкції в пакеті моделі (input_guard.json, view_detector) навчено лише «фронтальна ↔ бічна»
 * (CheXpert frontal vs lateral). Тому:
 * - детектор упевнений, що знімок фронтальний — «фронтальна (авто)»;
 * - не впевнений (або знімок визнано не фронтальним / незвичним) — «проєкція не визначена».
 */

/** ood_score = max(p(не фронтальна), відстань ознак); нижче цієї межі детектор упевнений, що знімок фронтальний. */
export const FRONTAL_CONFIDENT_BELOW = 0.3;

export const VIEW_UNKNOWN_UK = 'проєкція не визначена';
export const VIEW_FRONTAL_AUTO_UK = 'фронтальна (авто)';

const VIEW_LONG_UK: Record<string, string> = {
  PA: 'PA (задньо-передня)',
  AP: 'AP (передньо-задня)',
  LL: 'бічна',
  LATERAL: 'бічна',
};

export interface ViewAnalysis {
  oodScore: number | null;
  inputWarnings: unknown;
}

export interface ViewInfo {
  /** Короткий підпис: «PA», «AP», «LL», «фронтальна (авто)», «проєкція не визначена». */
  label: string;
  /** Для PDF: «PA (задньо-передня)», …; авто й невідома — як `label`. */
  labelLong: string;
  /** true — визначено детектором, а не з DICOM / вибору лаборанта. */
  auto: boolean;
}

export function viewInfo(viewPosition: string | null | undefined, analysis: ViewAnalysis | null): ViewInfo {
  const v = (viewPosition ?? '').trim().toUpperCase();
  if (v) return { label: v, labelLong: VIEW_LONG_UK[v] ?? v, auto: false };
  const warnings = (analysis?.inputWarnings ?? []) as InputWarning[];
  const frontal =
    analysis !== null &&
    analysis.oodScore !== null &&
    analysis.oodScore < FRONTAL_CONFIDENT_BELOW &&
    !warnings.some((w) => w.code === 'not_frontal' || w.code === 'unusual_image');
  const label = frontal ? VIEW_FRONTAL_AUTO_UK : VIEW_UNKNOWN_UK;
  return { label, labelLong: label, auto: frontal };
}
