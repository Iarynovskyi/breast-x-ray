import { Button, Modal } from '@mantine/core';

import type { PatientConflict } from '../../api/types';

/**
 * У DICOM інший пацієнт, ніж вказаний у формі: без мовчазного злиття — лаборант обирає, кого брати.
 * Знімок дослідження, що вже є в системі, лишається в дослідженні свого пацієнта (тоді — лише «з файлу»).
 */
export function ConflictModal({
  conflict,
  names,
  onChoose,
}: {
  conflict: PatientConflict | null;
  names: string[];
  onChoose: (choice: 'file' | 'selected' | null) => void;
}) {
  const canSelected = conflict?.conflicts.every((c) => c.canUseSelected) ?? false;
  return (
    <Modal
      opened={Boolean(conflict)}
      onClose={() => onChoose(null)}
      title="Інший пацієнт у файлі DICOM"
      centered
      size="lg"
    >
      {conflict && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="conflict-modal">
          <span>{conflict.message}</span>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            {conflict.conflicts.map((c) => (
              <li key={c.index}>
                <b>{names[c.index] ?? `Файл ${c.index + 1}`}</b>: у файлі —{' '}
                {c.filePatientCode ? `пацієнт ${c.filePatientCode}` : 'пацієнт, якого ще немає в системі'}
                {!c.canUseSelected && ' (знімок уже є в системі — лишиться в дослідженні цього пацієнта)'}
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="default" onClick={() => onChoose(null)}>
              Скасувати
            </Button>
            <Button variant="outline" onClick={() => onChoose('file')}>
              Взяти пацієнта з файлу
            </Button>
            <Button disabled={!canSelected} onClick={() => onChoose('selected')}>
              Додати до {conflict.selectedCode}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
