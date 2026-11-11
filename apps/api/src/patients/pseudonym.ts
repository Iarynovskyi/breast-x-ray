import { createHmac } from 'node:crypto';

/**
 * Псевдонім пацієнта: HMAC-SHA256(PatientID, секрет з env), hex.
 * Той самий PatientID дає той самий хеш (так зв'язуються дослідження одного пацієнта), а без секрету
 * відновити PatientID з хешу не можна навіть перебором коротких номерів.
 * Порожній PatientID — дослідження без пацієнта: окремий псевдонім на кожне дослідження.
 */
export function patientIdHash(
  secret: string,
  patientId: string | null | undefined,
  studyInstanceUid: string,
): string {
  const id = (patientId ?? '').trim();
  const key = id ? `pid:${id}` : `study:${studyInstanceUid}`;
  return createHmac('sha256', secret).update(key, 'utf8').digest('hex');
}
