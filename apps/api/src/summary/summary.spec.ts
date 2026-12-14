import type { Prediction } from '../common/types';
import { buildSummary, summaryNote } from './summary';

const buildSummaryUk = (i: Parameters<typeof buildSummary>[0], tpl?: Parameters<typeof buildSummary>[2]) =>
  buildSummary(i, 'uk', tpl);
const SUMMARY_NOTE_UK = summaryNote('uk');
import templates from './templates.uk.json';

function p(name_en: string, name_uk: string, probability: number, level: Prediction['level']): Prediction {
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

describe('buildSummary (uk)', () => {
  it('ймовірні й можливі ознаки за спаданням ймовірності, назви з малої літери', () => {
    const text = buildSummaryUk({ predictions: BASE, unreliable: false, inputWarnings: [] });
    const lines = text.split('\n');
    expect(lines[0]).toBe('Ймовірні ознаки: кардіомегалія, плевральний випіт.');
    expect(lines[1]).toBe('Можливі ознаки: набряк легень.');
    expect(lines[2]).toBe(templates.devices);
    expect(lines.at(-1)).toBe(templates.devices);
    expect(text).not.toContain(SUMMARY_NOTE_UK);
    expect(text).not.toContain('сформовано автоматично');
    expect(text).not.toContain('пневмоторакс');
    expect(text).not.toContain('Без патологій');
  });

  it('без знахідок: окремий рядок; «Без патологій» і пристрої в переліки не потрапляють', () => {
    const preds = [
      p('No Finding', 'Без патологій', 0.9, 'likely'),
      p('Edema', 'Набряк легень', 0.1, 'unlikely'),
    ];
    const text = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [] });
    expect(text.split('\n')).toEqual([templates.noFindings]);
  });

  it('«переглянути» без знахідок: норма не підтверджена (а не «не виявлено»)', () => {
    const preds = [
      p('No Finding', 'Без патологій', 0.4, 'unlikely'),
      p('Edema', 'Набряк легень', 0.2, 'unlikely'),
    ];
    const mid = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [], risk: 'mid' });
    expect(mid.split('\n')[0]).toBe('Явних знахідок немає, але норма не підтверджена.');
    const low = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [], risk: 'low' });
    expect(low.split('\n')[0]).toBe(templates.noFindings);
  });

  it('зауваження якості: з повідомлень попереджень', () => {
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
      `Знімок ненадійний для автоматичного аналізу: Схоже, це не фронтальна (PA/AP) рентгенограма грудної клітки ` +
        `(бічна проєкція або інше зображення). Структурований висновок не сформовано, знімок потребує перегляду лікарем.`,
    );
    expect(text).not.toContain('кардіомегалія');
  });

  it('ненадійний без попереджень: текст без причин', () => {
    const text = buildSummaryUk({ predictions: BASE, unreliable: true, inputWarnings: [] });
    expect(text.split('\n')[0]).toBe(templates.unreliableNoReason);
  });

  it('рівень: з ймовірності (поле level сервісу моделі ігнорується): 0.45 вище порогу -> «можливо»', () => {
    const preds = [{ ...p('Edema', 'Набряк легень', 0.45, 'possible'), level: 'likely' as const }];
    expect(buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [] })).toContain(
      'Можливі ознаки: набряк легень.',
    );
  });

  it('службове речення: окремо (примітка картки й колонтитул PDF)', () => {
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

describe('buildSummary (en)', () => {
  it('англійський шаблон: ті самі рядки, назви станів англійською', () => {
    const text = buildSummary({ predictions: BASE, unreliable: false, inputWarnings: [] }, 'en');
    expect(text.split('\n').slice(0, 2)).toEqual([
      'Likely signs: cardiomegaly, pleural effusion.',
      'Possible signs: pulmonary edema.',
    ]);
    expect(summaryNote('en')).toMatch(/^Template generated automatically/);
  });

  it('ненадійний знімок: причина текстом за кодом попередження, мовою висновку', () => {
    const w = [
      { code: 'too_dark', severity: 'severe', message: 'Знімок занадто темний (середня яскравість 12/255).' },
    ];
    expect(buildSummary({ predictions: BASE, unreliable: true, inputWarnings: w }, 'en')).toContain(
      'Image too dark (mean brightness 12/255)',
    );
    expect(buildSummary({ predictions: BASE, unreliable: true, inputWarnings: w }, 'uk')).toContain(
      'Знімок занадто темний (середня яскравість 12/255)',
    );
  });
});

describe('buildSummary: ієрархія показу (common/hierarchy.ts)', () => {
  const opacity = p('Lung Opacity', 'Затемнення в легенях', 0.9, 'likely');
  const enlarged = p('Enlarged Cardiomediastinum', 'Розширення середостіння', 0.45, 'possible');

  it('показана конкретна причина: затемнення окремо не згадується (обидві мови)', () => {
    const preds = [opacity, p('Atelectasis', 'Ателектаз', 0.42, 'possible')];
    const uk = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [] });
    expect(uk.split('\n')[0]).toBe('Можливі ознаки: ателектаз.');
    expect(uk).not.toContain('затемнення');
    const en = buildSummary({ predictions: preds, unreliable: false, inputWarnings: [] }, 'en');
    expect(en).toContain('atelectasis');
    expect(en).not.toContain('lung opacity');
  });

  it('без конкретної причини затемнення лишається', () => {
    const preds = [opacity, p('Atelectasis', 'Ателектаз', 0.1, 'unlikely')];
    const uk = buildSummaryUk({ predictions: preds, unreliable: false, inputWarnings: [] });
    expect(uk.split('\n')[0]).toBe('Ймовірні ознаки: затемнення в легенях.');
  });

  it('кардіомегалія ховає розширення середостіння; без неї: воно лишається', () => {
    const cardio = p('Cardiomegaly', 'Кардіомегалія', 0.8, 'likely');
    const withCardio = buildSummaryUk({
      predictions: [enlarged, cardio],
      unreliable: false,
      inputWarnings: [],
    });
    expect(withCardio).toBe('Ймовірні ознаки: кардіомегалія.');
    const alone = buildSummaryUk({ predictions: [enlarged], unreliable: false, inputWarnings: [] });
    expect(alone).toBe('Можливі ознаки: розширення середостіння.');
  });
});
