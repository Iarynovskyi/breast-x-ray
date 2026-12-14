export const ANALYSIS_ERRORS = [
  'ANALYSIS_NO_XRAY',
  'ANALYSIS_REJECTED',
  'ANALYSIS_FAILED',
  'REANALYSIS_FAILED',
] as const;
export type AnalysisErrorCode = (typeof ANALYSIS_ERRORS)[number];

export function formatAnalysisError(code: AnalysisErrorCode, detail = ''): string {
  return detail ? `${code}: ${detail}` : code;
}

export function analysisError(stored: string | null | undefined): { code: string; detail: string } | null {
  if (!stored) return null;
  const m = /^([A-Z][A-Z_]+)(?::\s*(.*))?$/s.exec(stored);
  if (m && (ANALYSIS_ERRORS as readonly string[]).includes(m[1])) return { code: m[1], detail: m[2] ?? '' };
  return { code: 'ANALYSIS_FAILED', detail: stored };
}

export const UPLOAD_ERRORS = [
  'UPLOAD_UNSUPPORTED_TYPE',
  'UPLOAD_DICOM_REJECTED',
  'UPLOAD_FILE_REJECTED',
  'UPLOAD_STORE_FAILED',
  'UPLOAD_ORTHANC_FAILED',
] as const;
export type UploadErrorCode = (typeof UPLOAD_ERRORS)[number];

export function formatUploadError(code: UploadErrorCode, detail = ''): string {
  return detail ? `${code}: ${detail}` : code;
}

export function uploadError(stored: string | null | undefined): { code: string; detail: string } | null {
  if (!stored) return null;
  const m = /^([A-Z][A-Z_]+)(?::\s*(.*))?$/s.exec(stored);
  if (m && (UPLOAD_ERRORS as readonly string[]).includes(m[1])) return { code: m[1], detail: m[2] ?? '' };
  return { code: 'UPLOAD_STORE_FAILED', detail: stored };
}
