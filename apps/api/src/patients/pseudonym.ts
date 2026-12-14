import { createHmac } from 'node:crypto';

export function patientIdHash(
  secret: string,
  patientId: string | null | undefined,
  studyInstanceUid: string,
): string {
  const id = (patientId ?? '').trim();
  const key = id ? `pid:${id}` : `study:${studyInstanceUid}`;
  return createHmac('sha256', secret).update(key, 'utf8').digest('hex');
}
