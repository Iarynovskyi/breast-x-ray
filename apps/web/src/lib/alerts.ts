import { useSyncExternalStore } from 'react';

/**
 * Сигнал лікарю про новий «першочерговий» знімок з критичним станом (подія SSE study.analyzed з critical).
 * Вмикається в меню користувача; налаштування — у браузері цього лікаря (localStorage), за замовчуванням вимкнено.
 * Звук — короткий подвійний тон WebAudio (без файлів); візуально — плашка з посиланням на картку і «(!)» у заголовку
 * вкладки, поки плашку не закрито.
 */
export interface CriticalAlert {
  studyId: string;
  number: number;
  critical: string[];
  at: number;
}

const KEY = 'mediscan.criticalAlerts';
let enabled = read();
let items: CriticalAlert[] = [];
const listeners = new Set<() => void>();
let audio: AudioContext | null = null;

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

function emit(): void {
  if (typeof document !== 'undefined') {
    const base = document.title.replace(/^\(!\)\s*/, '');
    document.title = items.length ? `(!) ${base}` : base;
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function alertsEnabled(): boolean {
  return enabled;
}

/** Вмикання — з кліку користувача: тоді ж «розблоковується» звук (браузери не грають звук без жесту). */
export function setAlertsEnabled(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* сховище недоступне — налаштування до перезавантаження сторінки */
  }
  if (on) unlockAudio();
  else items = [];
  emit();
}

function unlockAudio(): void {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    void audio.resume();
  } catch {
    audio = null;
  }
}

/** Подвійний тон ~0.4 с; якщо браузер не дозволив звук (немає жесту після перезавантаження) — лише плашка. */
export function playAlertSound(): void {
  try {
    unlockAudio();
    if (!audio || audio.state !== 'running') return;
    const t0 = audio.currentTime;
    [880, 1175].forEach((freq, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      const start = t0 + i * 0.2;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain).connect(audio!.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    });
  } catch {
    /* звук недоступний — лишається плашка */
  }
}

/** Новий критичний знімок: плашка (до 3 останніх) і звук — якщо сигнал увімкнено. */
export function pushCriticalAlert(a: Omit<CriticalAlert, 'at'>): boolean {
  if (!enabled || !a.critical.length) return false;
  items = [{ ...a, at: Date.now() }, ...items.filter((x) => x.studyId !== a.studyId)].slice(0, 3);
  emit();
  playAlertSound();
  return true;
}

export function dismissAlert(studyId: string): void {
  items = items.filter((x) => x.studyId !== studyId);
  emit();
}

export function useCriticalAlerts(): CriticalAlert[] {
  return useSyncExternalStore(subscribe, () => items);
}

export function useAlertsEnabled(): boolean {
  return useSyncExternalStore(subscribe, () => enabled);
}

/** Для тестів: скинути стан модуля. */
export function resetAlertsForTest(on = false): void {
  enabled = on;
  items = [];
  emit();
}
