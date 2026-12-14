import type { InputWarning, Prediction } from '../common/types';
import { coveredByCause } from '../common/hierarchy';
import { levelForDisplay as levelOf } from '../common/levels';
import { warningText } from '../common/warnings';
import { classNameLower, DEFAULT_LANG, type Lang } from '../i18n/messages';
import enTemplates from './templates.en.json';
import ukTemplates from './templates.uk.json';

export type SummaryTemplates = typeof ukTemplates;
export const SUMMARY_TEMPLATES: Record<Lang, SummaryTemplates> = { en: enTemplates, uk: ukTemplates };

const NO_FINDING = 'No Finding';
const DEVICES = 'Support Devices';

export interface SummaryInput {
  predictions: Prediction[];
  unreliable: boolean;
  inputWarnings: InputWarning[];
  risk?: 'high' | 'mid' | 'low' | null;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
}

function reasons(lang: Lang, warnings: InputWarning[]): string {
  return warnings
    .map((w) =>
      warningText(lang, w)
        .trim()
        .replace(/[.\s]+$/, ''),
    )
    .join('; ');
}

export function summaryNote(lang: Lang = DEFAULT_LANG): string {
  return SUMMARY_TEMPLATES[lang].note;
}

export function buildSummary(
  input: SummaryInput,
  lang: Lang = DEFAULT_LANG,
  templates: SummaryTemplates = SUMMARY_TEMPLATES[lang],
): string {
  const lines: string[] = [];
  if (input.unreliable) {
    const severe = input.inputWarnings.filter((w) => w.severity === 'severe');
    const why = reasons(lang, severe.length ? severe : input.inputWarnings);
    lines.push(why ? fill(templates.unreliable, { reasons: why }) : templates.unreliableNoReason);
    return lines.join('\n');
  }
  const findings = input.predictions
    .filter((p) => p.name_en !== NO_FINDING && p.name_en !== DEVICES)
    .filter((p) => !coveredByCause(p, input.predictions))
    .sort((a, b) => b.probability - a.probability);
  const likely = findings.filter((p) => levelOf(p) === 'likely');
  const possible = findings.filter((p) => levelOf(p) === 'possible');
  const list = (ps: Prediction[]) => ps.map((p) => classNameLower(lang, p.name_en)).join(', ');
  if (likely.length) lines.push(fill(templates.likely, { list: list(likely) }));
  if (possible.length) lines.push(fill(templates.possible, { list: list(possible) }));
  if (!likely.length && !possible.length) {
    lines.push(input.risk === 'mid' ? templates.noFindingsReview : templates.noFindings);
  }
  const devices = input.predictions.find((p) => p.name_en === DEVICES);
  if (devices && levelOf(devices) !== 'unlikely') lines.push(templates.devices);
  if (input.inputWarnings.length)
    lines.push(fill(templates.qualityNote, { reasons: reasons(lang, input.inputWarnings) }));
  return lines.join('\n');
}
