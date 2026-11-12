import { Autocomplete } from '@mantine/core';

import { usePatients } from '../../api/client';

/** «Номер пацієнта в системі»: автодоповнення за П-… (лише внутрішні номери). Порожньо — новий пацієнт. */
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
  const counts = new Map((data ?? []).map((p) => [p.code, p.studies]));
  return (
    <Autocomplete
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      data={(data ?? []).map((p) => p.code)}
      renderOption={({ option }) => (
        <span>
          {option.value}{' '}
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            · досліджень: {counts.get(option.value) ?? 0}
          </span>
        </span>
      )}
      size={size}
      autoComplete="off"
      inputMode="text"
    />
  );
}
