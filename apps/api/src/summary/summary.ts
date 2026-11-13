import type { InputWarning, Prediction } from '../common/types';
import { levelOf } from '../common/levels';
import defaultTemplates from './templates.uk.json';

export type SummaryTemplates = Omit<typeof defaultTemplates, '_comment'>;

const NO_FINDING = 'No Finding';
const DEVICES = 'Support Devices';

export interface SummaryInput {
  predictions: Prediction[];
  unreliable: boolean;
  inputWarnings: InputWarning[];
  /** Ризик робочого списку: «переглянути» без знахідок — модель не підтверджує норму (noFindingsReview). */
  risk?: 'high' | 'mid' | 'low' | null;
}

/** «Набряк легень» -> «набряк легень» у переліку (перша літера мала). */
function inList(name: string): string {
  return name.charAt(0).toLocaleLowerCase('uk-UA') + name.slice(1);
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
}

/** Повідомлення попереджень без кінцевої крапки, через «; ». */
function reasons(warnings: InputWarning[]): string {
  return warnings.map((w) => w.message.trim().replace(/[.\s]+$/, '')).join('; ');
}

/** Службове речення про автоматичний шаблон: окрема примітка в картці й колонтитул PDF, не частина висновку. */
export const SUMMARY_NOTE_UK: string = defaultTemplates.note;

/**
 * Короткий український висновок з рівнів станів (шаблони — templates.uk.json). Рядки:
 *  ймовірні ознаки -> можливі ознаки -> медичні пристрої -> зауваження якості.
 * Ненадійний знімок: лише пояснення (ймовірностям на такому знімку не можна довіряти).
 * Службового речення (SUMMARY_NOTE_UK) тут немає: текст стає початковим значенням висновку лікаря.
 */
export function buildSummaryUk(input: SummaryInput, templates: SummaryTemplates = defaultTemplates): string {
  const lines: string[] = [];
  if (input.unreliable) {
    const severe = input.inputWarnings.filter((w) => w.severity === 'severe');
    const why = reasons(severe.length ? severe : input.inputWarnings);
    lines.push(why ? fill(templates.unreliable, { reasons: why }) : templates.unreliableNoReason);
    return lines.join('\n');
  }
  const findings = input.predictions
    .filter((p) => p.name_en !== NO_FINDING && p.name_en !== DEVICES)
    .sort((a, b) => b.probability - a.probability);
  const likely = findings.filter((p) => levelOf(p) === 'likely');
  const possible = findings.filter((p) => levelOf(p) === 'possible');
  if (likely.length)
    lines.push(fill(templates.likely, { list: likely.map((p) => inList(p.name_uk)).join(', ') }));
  if (possible.length) {
    lines.push(fill(templates.possible, { list: possible.map((p) => inList(p.name_uk)).join(', ') }));
  }
  if (!likely.length && !possible.length) {
    lines.push(input.risk === 'mid' ? templates.noFindingsReview : templates.noFindings);
  }
  const devices = input.predictions.find((p) => p.name_en === DEVICES);
  if (devices && levelOf(devices) !== 'unlikely') lines.push(templates.devices);
  if (input.inputWarnings.length)
    lines.push(fill(templates.qualityNote, { reasons: reasons(input.inputWarnings) }));
  return lines.join('\n');
}
