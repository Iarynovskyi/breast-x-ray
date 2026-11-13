import type { Prediction } from '../common/types';
import { buildSummaryUk, SUMMARY_NOTE_UK } from './summary';
import templates from './templates.uk.json';

function p(name_en: string, name_uk: string, probability: number, level: Prediction['level']): Prediction {
  // рівень — з ймовірності й порогу (common/levels.ts): likely >= 0.5, possible — від порогу до 0.5
  const threshold = level === 'unlikely' ? Math.min(1, probability + 0.05) : Math.min(probability, 0.3);
  return { id: 0, name_en, name_uk, probability, threshold, is_detected: level !== 'unlikely', level };
}

const BASE = [
  p('No Finding', 'Без патологій', 0.1, 'unlikely'),
  p('Pleural Effusion', 'Плевральний випіт', 0.81, 'likely'),
  p('Cardiomegaly', 'Кардіомегалія', 0.9, 'likely'),
  p('Edema', 'Набряк легень', 0.45, 'possible'),
  p('Pneumothorax', 'Пневмоторакс', 0.05, 'unlikely'),
  p('Support Devices', 'Медичні пристрої', 0.95, 'likely'),
];

describe('buildSummaryUk', () => {
  it('ймовірні й можливі ознаки за спаданням ймовірності, назви з малої літери', () => {
    const text = buildSummaryUk({ predictions: BASE, unreliable: false, inputWarnings: [] });
    const lines = text.split('\n');
    expect(lines[0]).toBe('Ймовірні ознаки: кардіомегалія, плевральний випіт.');
    expect(lines[1]).toBe('Можливі ознаки: набряк легень.');
    expect(lines[2]).toBe(templates.devices);
    expect(lines.at(-1)).toBe(templates.devices);
    expect(text).not.toContain(SUMMARY_NOTE_UK); // службове речення — не частина висновку
    expect(text).not.toContain('сформовано автоматично');
    expect(text).not.toContain('пневмоторакс');
    expect(text).not.toContain('Без патологій');
  });

  it('без знахідок — окремий рядок; «Без патологій» і пристрої в переліки не потрапляють', () => {
    const preds = [
      p('No Finding', 'Без патологій', 0.9, 'likely'),
      p('Edema', 'Набряк легень', 0.1, 'unlikely'),
    ];
    const text = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [] });
    expect(text.split('\n')).toEqual([templates.noFindings]);
  });

  it('«переглянути» без знахідок — норма не підтверджена (а не «не виявлено»)', () => {
    const preds = [
      p('No Finding', 'Без патологій', 0.4, 'unlikely'),
      p('Edema', 'Набряк легень', 0.2, 'unlikely'),
    ];
    const mid = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [], risk: 'mid' });
    expect(mid.split('\n')[0]).toBe('Явних знахідок немає, але норма не підтверджена.');
    const low = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [], risk: 'low' });
    expect(low.split('\n')[0]).toBe(templates.noFindings);
  });

  it('зауваження якості — з повідомлень попереджень', () => {
    const text = buildSummaryUk({
      predictions: BASE,
      unreliable: false,
      inputWarnings: [{ code: 'low_contrast', severity: 'warning', message: 'Низький контраст.' }],
    });
    expect(text).toContain('Зауваження щодо якості: Низький контраст.');
  });

  it('ненадійний знімок: лише причини (severe), без переліку станів', () => {
    const text = buildSummaryUk({
      predictions: BASE,
      unreliable: true,
      inputWarnings: [
        { code: 'not_frontal', severity: 'severe', message: 'Схоже, це не фронтальна проєкція.' },
        { code: 'low_contrast', severity: 'warning', message: 'Низький контраст.' },
      ],
    });
    expect(text).toBe(
      `Знімок ненадійний для автоматичного аналізу: Схоже, це не фронтальна проєкція. Структурований висновок ` +
        `не сформовано, знімок потребує перегляду лікарем.`,
    );
    expect(text).not.toContain('кардіомегалія');
  });

  it('ненадійний без попереджень — текст без причин', () => {
    const text = buildSummaryUk({ predictions: BASE, unreliable: true, inputWarnings: [] });
    expect(text.split('\n')[0]).toBe(templates.unreliableNoReason);
  });

  it('рівень — з ймовірності (поле level сервісу моделі ігнорується): 0.45 вище порогу -> «можливо»', () => {
    const preds = [{ ...p('Edema', 'Набряк легень', 0.45, 'possible'), level: 'likely' as const }];
    expect(buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [] })).toContain(
      'Можливі ознаки: набряк легень.',
    );
  });

  it('службове речення — окремо (примітка картки й колонтитул PDF)', () => {
    expect(SUMMARY_NOTE_UK).toBe(templates.note);
    expect(SUMMARY_NOTE_UK).toMatch(/^Шаблон висновку сформовано автоматично.*перевірки лікарем\.$/);
  });

  it('шаблони можна підмінити', () => {
    const custom = { ...templates, likely: 'Л: {list}' };
    expect(buildSummaryUk({ predictions: BASE, unreliable: false, inputWarnings: [] }, custom)).toContain(
      'Л: кардіомегалія, плевральний випіт',
    );
  });
});
