import type { OrthancSeries } from './orthanc.client';

/** Рентгенограми: CR / DX (DR — нестандартний код, але трапляється в апаратах). */
export const XRAY_MODALITIES = new Set(['CR', 'DX', 'DR']);

/** Позначка серій результатів MediScan (SR і Secondary Capture, фаза 3): Manufacturer + SeriesDescription. */
export const MEDISCAN_MANUFACTURER = 'MediScan';
export const MEDISCAN_SERIES_DESCRIPTION = 'MediScan AI';

/**
 * Серія, створена самим MediScan (результати для PACS). Прийом її пропускає: не аналізує, не створює з неї
 * досліджень і не рахує як новий знімок. knownUids — SeriesInstanceUID з таблиці pacs_exports (надійніше за теги:
 * зовнішній PACS міг їх змінити).
 */
export function isMediScanSeries(s: OrthancSeries, knownUids: ReadonlySet<string> = new Set()): boolean {
  const uid = (s.MainDicomTags.SeriesInstanceUID ?? '').trim();
  if (uid && knownUids.has(uid)) return true;
  return (
    (s.MainDicomTags.Manufacturer ?? '').trim() === MEDISCAN_MANUFACTURER &&
    (s.MainDicomTags.SeriesDescription ?? '').trim().startsWith(MEDISCAN_SERIES_DESCRIPTION)
  );
}

/** Пріоритет проєкції: PA, AP, невідома; бічні та інші — в кінці (модель позначить їх як not_frontal). */
export function viewRank(view: string | null | undefined): number {
  const v = (view ?? '').trim().toUpperCase();
  if (v === 'PA') return 0;
  if (v === 'AP') return 1;
  if (v === '') return 2;
  return 3;
}

/** Серія для аналізу: рентгенівська, не MediScan, найкраща проєкція; за рівності — порядок Orthanc. */
export function pickSeries(series: OrthancSeries[]): OrthancSeries | null {
  const xray = series
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !isMediScanSeries(s))
    .filter(({ s }) => XRAY_MODALITIES.has((s.MainDicomTags.Modality ?? '').trim().toUpperCase()))
    .filter(({ s }) => s.Instances.length > 0)
    .sort(
      (a, b) =>
        viewRank(a.s.MainDicomTags.ViewPosition) - viewRank(b.s.MainDicomTags.ViewPosition) || a.i - b.i,
    );
  return xray[0]?.s ?? null;
}

/** Кількість інстанцій знімків у дослідженні без серій MediScan (щоб помітити нові знімки). */
export function imageInstanceCount(series: OrthancSeries[], knownUids?: ReadonlySet<string>): number {
  return series.filter((s) => !isMediScanSeries(s, knownUids)).reduce((n, s) => n + s.Instances.length, 0);
}
