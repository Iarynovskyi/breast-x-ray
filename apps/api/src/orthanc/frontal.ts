import type { OrthancSeries } from './orthanc.client';

export const XRAY_MODALITIES = new Set(['CR', 'DX', 'DR']);

export const MEDISCAN_MANUFACTURER = 'MediScan';
export const MEDISCAN_SERIES_DESCRIPTION = 'MediScan AI';

export function isMediScanSeries(s: OrthancSeries, knownUids: ReadonlySet<string> = new Set()): boolean {
  const uid = (s.MainDicomTags.SeriesInstanceUID ?? '').trim();
  if (uid && knownUids.has(uid)) return true;
  return (
    (s.MainDicomTags.Manufacturer ?? '').trim() === MEDISCAN_MANUFACTURER &&
    (s.MainDicomTags.SeriesDescription ?? '').trim().startsWith(MEDISCAN_SERIES_DESCRIPTION)
  );
}

export function viewRank(view: string | null | undefined): number {
  const v = (view ?? '').trim().toUpperCase();
  if (v === 'PA') return 0;
  if (v === 'AP') return 1;
  if (v === '') return 2;
  return 3;
}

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

export function imageInstanceCount(series: OrthancSeries[], knownUids?: ReadonlySet<string>): number {
  return series.filter((s) => !isMediScanSeries(s, knownUids)).reduce((n, s) => n + s.Instances.length, 0);
}
