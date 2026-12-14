export interface PreviousCandidate {
  id: string;
  number: number;
  studyDate: Date | null;
  receivedAt: Date;
  status: string;
  unreliable: boolean;
  analysisId: string | null;
}

export function comparableAsPrevious(
  s: Pick<PreviousCandidate, 'status' | 'unreliable' | 'analysisId'>,
): boolean {
  return (s.status === 'done' || s.status === 'reviewed') && !s.unreliable && s.analysisId !== null;
}

function chronological(a: PreviousCandidate, b: PreviousCandidate): number {
  const key = (s: PreviousCandidate) => (s.studyDate ?? s.receivedAt).getTime();
  return key(a) - key(b) || a.number - b.number;
}

export function previousLinks(studies: PreviousCandidate[]): Map<string, string | null> {
  const sorted = [...studies].sort(chronological);
  const links = new Map<string, string | null>();
  let last: string | null = null;
  for (const s of sorted) {
    links.set(s.id, last);
    if (comparableAsPrevious(s)) last = s.id;
  }
  return links;
}
