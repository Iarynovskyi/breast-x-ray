import { type Lang, type MessageKey, MESSAGES, t } from '../i18n/messages';
import type { InputWarning } from './types';

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const PATTERNS: Record<string, { re: RegExp; keys: string[] }> = {
  low_resolution: { re: new RegExp(`${NUM}\\s*[x×]\\s*${NUM}`), keys: ['h', 'w'] },
  too_small: { re: new RegExp(`${NUM}\\s*[x×]\\s*${NUM}`), keys: ['h', 'w'] },
  too_dark: { re: new RegExp(`${NUM}\\s*/\\s*255`), keys: ['mean'] },
  too_bright: { re: new RegExp(`${NUM}\\s*/\\s*255`), keys: ['mean'] },
  low_contrast: { re: new RegExp(`std\\s*${NUM}`, 'i'), keys: ['std'] },
  blurry: { re: new RegExp(`${NUM}\\s*\\)`), keys: ['lap'] },
  uniform: { re: new RegExp(`${NUM}\\s*(?:з|of|/)\\s*255`), keys: ['range'] },
};

export interface WarningReason {
  code: string;
  severity: string;
  params: Record<string, string>;
  message: string;
}

export function warningReason(w: InputWarning): WarningReason {
  const pat = PATTERNS[w.code];
  const params: Record<string, string> = {};
  const m = pat?.re.exec(w.message);
  if (pat && m) pat.keys.forEach((k, i) => (params[k] = (m[i + 1] ?? '').replace(',', '.')));
  return { code: w.code, severity: w.severity, params, message: w.message };
}

export function knownWarning(code: string): boolean {
  return `warning.${code}` in MESSAGES.en;
}

export function warningText(lang: Lang, w: InputWarning): string {
  const r = warningReason(w);
  const missing = (PATTERNS[r.code]?.keys ?? []).some((k) => !r.params[k]);
  return knownWarning(r.code) && !missing ? t(lang, `warning.${r.code}` as MessageKey, r.params) : w.message;
}
