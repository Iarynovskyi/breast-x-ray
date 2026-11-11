import type { OrthancSeries } from './orthanc.client';

/** Рентгенограми: CR / DX (DR — нестандартний код, але трапляється в апаратах). */
export const XRAY_MODALITIES = new Set(['CR', 'DX', 'DR']);

/** Пріоритет проєкції: PA, AP, невідома; бічні та інші — в кінці (модель позначить їх як not_frontal). */
function viewRank(view: string | undefined): number {
  const v = (view ?? '').trim().toUpperCase();
  if (v === 'PA') return 0;
  if (v === 'AP') return 1;
  if (v === '') return 2;
  return 3;
}

/** Серія для аналізу: рентгенівська, найкраща проєкція; за рівності — порядок Orthanc. null — рентгену немає. */
export function pickSeries(series: OrthancSeries[]): OrthancSeries | null {
  const xray = series
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => XRAY_MODALITIES.has((s.MainDicomTags.Modality ?? '').trim().toUpperCase()))
    .filter(({ s }) => s.Instances.length > 0)
    .sort(
      (a, b) =>
        viewRank(a.s.MainDicomTags.ViewPosition) - viewRank(b.s.MainDicomTags.ViewPosition) || a.i - b.i,
    );
  return xray[0]?.s ?? null;
}
