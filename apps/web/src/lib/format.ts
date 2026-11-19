import type { Level } from '../api/types';

export const LEVEL_UK: Record<Level, string> = {
  likely: 'ймовірно',
  possible: 'можливо',
  unlikely: 'малоймовірно',
};

export function levelOf(p: { level: Level | null; is_detected: boolean }): Level {
  return p.level ?? (p.is_detected ? 'possible' : 'unlikely');
}

export const pct = (p: number) => `${Math.round(p * 100)}%`;

const two = (n: number) => String(n).padStart(2, '0');

/** «18:32» для сьогодні, інакше «11.11, 18:32». */
export function timeLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? hm : `${two(d.getDate())}.${two(d.getMonth() + 1)}, ${hm}`;
}

/** «щойно», «5 хв тому», «2 год тому»; старше доби — порожньо. */
export function agoLabel(iso: string, now: Date = new Date()): string {
  const s = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'щойно';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} хв тому`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} год тому`;
  return '';
}

/** «11.11.2026, 18:32». */
export function dateTimeLabel(iso: string): string {
  const d = new Date(iso);
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * Проєкція для UI. Підпис рахує api (common/view.ts — те саме правило, що в PDF і SR): «PA», «AP»,
 * «фронтальна (авто)», «проєкція не визначена». Без підпису (старий api) — з ViewPosition.
 */
export function viewLabel(s: { viewLabel?: string | null; viewPosition?: string | null }): string {
  return s.viewLabel || (s.viewPosition ? s.viewPosition.toUpperCase() : 'проєкція не визначена');
}
