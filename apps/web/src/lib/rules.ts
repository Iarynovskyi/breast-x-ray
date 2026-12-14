import type { Level, RiskReason, RiskStateRef } from '../api/types';
import i18n from '../i18n';
import { classNameLower, pct } from './format';

const t = (key: string, opts: Record<string, unknown> = {}) => i18n.t(key, opts) as string;

export interface LevelRuleParams {
  likelyMin: number;
  displayMethod?: string;
  noFindingCapped?: boolean;
}

export interface RiskRuleParams {
  critical: string[];
  highProbability: number;
  nonPathology: string[];
  generalSigns?: string[];
}

function list(items: string[]): string {
  return items.join(', ');
}

export function levelRuleText(p: LevelRuleParams): string {
  return [
    t('common:rules.level', { likely: pct(p.likelyMin) }),
    p.displayMethod && p.displayMethod !== 'risk' ? t('common:rules.levelDisplay') : '',
    p.noFindingCapped !== false ? t('common:rules.noFindingCap') : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function riskRuleText(p: RiskRuleParams): string {
  const quoted = p.nonPathology.map((en) =>
    i18n.language === 'uk' ? `«${className(en)}»` : `“${className(en)}”`,
  );
  return [
    t('common:rules.riskHigh', {
      critical: list(p.critical.map(classNameLower)),
      high: pct(p.highProbability),
    }),
    p.generalSigns?.length
      ? t('common:rules.riskGeneral', { list: list(p.generalSigns.map(classNameLower)) })
      : '',
    t('common:rules.riskLow'),
    t('common:rules.riskMid'),
    t('common:rules.nonPathology', { list: quoted.join(t('study:and')) }),
  ]
    .filter(Boolean)
    .join(' ');
}

function className(en: string): string {
  return t(`common:class.${en}`, { defaultValue: en });
}

const names = (ps: RiskStateRef[], withPct = false) =>
  ps.map((p) => `${classNameLower(p.name_en)}${withPct ? ` (${pct(p.probability)})` : ''}`).join(', ');

const hiddenNote = (ps: RiskStateRef[]) => (ps.some((p) => p.hidden) ? t('study:riskReason.hidden') : '');

export function riskReasonText(r: RiskReason | null | undefined): string | null {
  if (!r) return null;
  if (r.risk === 'high') {
    const parts: string[] = [];
    if (r.criticalLikely.length)
      parts.push(
        t('study:riskReason.criticalLikely', { list: names(r.criticalLikely) }) +
          hiddenNote(r.criticalLikely),
      );
    if (r.strong.length)
      parts.push(
        t('study:riskReason.strong', { high: pct(r.highProbability), list: names(r.strong, true) }) +
          hiddenNote(r.strong),
      );
    return t('study:riskReason.high', { parts: parts.join('; ') });
  }
  if (r.risk === 'mid') {
    const parts: string[] = [];
    if (r.criticalPossible.length)
      parts.push(
        t('study:riskReason.criticalPossible', { list: names(r.criticalPossible) }) +
          hiddenNote(r.criticalPossible),
      );
    if (r.likelyNonCritical.length)
      parts.push(
        t('study:riskReason.likelyNonCritical', {
          high: pct(r.highProbability),
          list: names(r.likelyNonCritical, true),
        }) + hiddenNote(r.likelyNonCritical),
      );
    if (r.generalStrong?.length)
      parts.push(
        t('study:riskReason.generalStrong', {
          high: pct(r.highProbability),
          list: names(r.generalStrong, true),
        }) + hiddenNote(r.generalStrong),
      );
    if (r.hiddenPossible?.length)
      parts.push(
        t('study:riskReason.hiddenPossible', { list: names(r.hiddenPossible, true) }) +
          hiddenNote(r.hiddenPossible),
      );
    if (!parts.length) return null;
    return t(r.deferrableScore ? 'study:riskReason.midDeferrable' : 'study:riskReason.mid', {
      parts: parts.join('; '),
    });
  }
  return null;
}

export function levelNoteText(
  note: { pathologies: { name_en: string; probability: number; level: Level }[] } | null | undefined,
): string | null {
  if (!note) return null;
  const found = note.pathologies;
  if (!found.length) return t('study:levelNote.none');
  const allPossible = found.every((x) => x.level === 'possible');
  const key = allPossible ? 'study:levelNote.possible' : 'study:levelNote.any';
  return t(key, {
    count: found.length,
    list: found.map((x) => `${classNameLower(x.name_en)} (${pct(x.probability)})`).join(', '),
  });
}
