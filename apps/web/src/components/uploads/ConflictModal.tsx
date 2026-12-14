import { Button, Modal } from '@mantine/core';
import { useTranslation } from 'react-i18next';

import type { PatientConflict } from '../../api/types';
import { patientLabel } from '../../lib/format';

export function ConflictModal({
  conflict,
  names,
  onChoose,
}: {
  conflict: PatientConflict | null;
  names: string[];
  onChoose: (choice: 'file' | 'selected' | null) => void;
}) {
  const { t } = useTranslation('upload');
  const canSelected = conflict?.conflicts.every((c) => c.canUseSelected) ?? false;
  return (
    <Modal
      opened={Boolean(conflict)}
      onClose={() => onChoose(null)}
      title={t('conflict.title')}
      centered
      size="lg"
    >
      {conflict && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="conflict-modal">
          <span>
            {t('conflict.text', {
              count: conflict.conflicts.length,
              selected: patientLabel(conflict.selectedCode),
            })}
          </span>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            {conflict.conflicts.map((c) => (
              <li key={c.index}>
                <b>{names[c.index] ?? t('conflict.file', { n: c.index + 1 })}</b>:{' '}
                {c.filePatientCode
                  ? t('conflict.filePatient', { code: patientLabel(c.filePatientCode) })
                  : t('conflict.newPatient')}
                {!c.canUseSelected && t('conflict.alreadyStored')}
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="default" onClick={() => onChoose(null)}>
              {t('common:actions.cancel')}
            </Button>
            <Button variant="outline" className="ms-btn-outline" onClick={() => onChoose('file')}>
              {t('conflict.useFile')}
            </Button>
            <Button disabled={!canSelected} onClick={() => onChoose('selected')}>
              {t('conflict.useSelected', { code: patientLabel(conflict.selectedCode) })}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
