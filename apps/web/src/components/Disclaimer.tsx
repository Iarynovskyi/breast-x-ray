export const DISCLAIMER = 'Не є медичним виробом. Рішення приймає лікар.';

export function Disclaimer({ extra }: { extra?: string }) {
  return (
    <footer
      role="note"
      style={{ color: 'var(--ms-faint)', fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: '8px 24px' }}
    >
      <span>{DISCLAIMER}</span>
      {extra && <span>{extra}</span>}
    </footer>
  );
}
