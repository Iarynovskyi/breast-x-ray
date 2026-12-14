import type { InputWarning } from './types';

export const FRONTAL_CONFIDENT_BELOW = 0.3;

export type ViewCode = string;
export const VIEW_FRONTAL_AUTO = 'frontal_auto';
export const VIEW_UNKNOWN = 'unknown';

export interface ViewAnalysis {
  oodScore: number | null;
  inputWarnings: unknown;
}

export interface ViewInfo {
  code: ViewCode;
  auto: boolean;
}

export function viewInfo(viewPosition: string | null | undefined, analysis: ViewAnalysis | null): ViewInfo {
  const v = (viewPosition ?? '').trim().toUpperCase();
  if (v) return { code: v, auto: false };
  const warnings = (analysis?.inputWarnings ?? []) as InputWarning[];
  const frontal =
    analysis !== null &&
    analysis.oodScore !== null &&
    analysis.oodScore < FRONTAL_CONFIDENT_BELOW &&
    !warnings.some((w) => ['not_frontal', 'unusual_image', 'not_xray', 'maybe_not_xray'].includes(w.code));
  return { code: frontal ? VIEW_FRONTAL_AUTO : VIEW_UNKNOWN, auto: frontal };
}

export function viewKey(viewPosition: string | null | undefined, analysis: ViewAnalysis | null): string {
  return viewInfo(viewPosition, analysis).code;
}
