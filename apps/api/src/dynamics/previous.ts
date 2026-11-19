/**
 * Єдине місце вибору «попереднього знімка» пацієнта. Від нього залежить усе, що порівнює з попереднім: блок
 * «Динаміка», «попередній знімок: …» у заголовку картки, кнопка «Порівняти з попереднім», `hasPrevious` у списку.
 * Збережений зв'язок — `Study.previousStudyId`, його перераховує `IngestService.relinkPrevious` за цим правилом.
 *
 * Попередній — найновіше раніше дослідження того самого пацієнта, з яким порівняння має сенс:
 * - аналіз завершено (`done` або `reviewed`) і він є (`analysisId`);
 * - знімок надійний: ненадійний (селфі, не рентген, погана якість) пропускається — у нього теж є ймовірності
 *   моделі (аналіз виконується завжди), але картка їх не показує, і порівнювати з ними не можна;
 * - пропускаються дослідження без аналізу, у черзі / в аналізі і з помилкою аналізу (`failed`).
 * Серії MediScan AI окремих досліджень не утворюють (`IngestService` їх пропускає, а в дослідженні аналізується
 * лише рентгенограма), тож на вибір не впливають.
 */
export interface PreviousCandidate {
  id: string;
  number: number;
  studyDate: Date | null;
  receivedAt: Date;
  status: string;
  unreliable: boolean;
  analysisId: string | null;
}

/** Чи може дослідження бути «попереднім» для порівняння. */
export function comparableAsPrevious(
  s: Pick<PreviousCandidate, 'status' | 'unreliable' | 'analysisId'>,
): boolean {
  return (s.status === 'done' || s.status === 'reviewed') && !s.unreliable && s.analysisId !== null;
}

/** Хронологічний ключ: дата з DICOM, інакше — час надходження; за рівності — номер дослідження. */
function chronological(a: PreviousCandidate, b: PreviousCandidate): number {
  const key = (s: PreviousCandidate) => (s.studyDate ?? s.receivedAt).getTime();
  return key(a) - key(b) || a.number - b.number;
}

/**
 * Для кожного дослідження пацієнта — id попереднього (або null). Знімки можуть надходити не в хронологічному
 * порядку, тож рахується для всіх досліджень пацієнта разом.
 */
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
