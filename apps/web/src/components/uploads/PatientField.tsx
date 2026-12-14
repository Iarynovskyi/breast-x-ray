import { useTranslation } from 'react-i18next';
import { Autocomplete } from '@mantine/core';

import { usePatients } from '../../api/client';
import { patientLabel } from '../../lib/format';

const CODE_QUERY = /^\s*(?:[ПпPp]\s*-?\s*)?№?\s*\d*\s*$/;

export function PatientField({
  value,
  onChange,
  label,
  placeholder,
  size = 'md',
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder: string;
  size?: 'md' | 'lg';
}) {
  const { data } = usePatients(value);
  const { t } = useTranslation('upload');
  const counts = new Map((data ?? []).map((p) => [patientLabel(p.code), p.studies]));
  return (
    <Autocomplete
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      data={CODE_QUERY.test(value) ? [...counts.keys()] : []}
      filter={({ options }) => options}
      renderOption={({ option }) => (
        <span>
          {option.value}{' '}
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            · {t('patientStudies', { count: counts.get(option.value) ?? 0 })}
          </span>
        </span>
      )}
      size={size}
      autoComplete="off"
      inputMode="text"
    />
  );
}
