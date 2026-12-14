import { useTranslation } from 'react-i18next';

export function Disclaimer({ extra }: { extra?: string }) {
  const { t } = useTranslation();
  return (
    <footer
      role="note"
      style={{ color: 'var(--ms-faint)', fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: '8px 24px' }}
    >
      <span>{t('disclaimer')}</span>
      {extra && <span>{extra}</span>}
    </footer>
  );
}
