import { SegmentedControl } from '@mantine/core';
import { useTranslation } from 'react-i18next';

import { useAuth } from '../auth/AuthProvider';
import { currentLang, type Lang } from '../i18n';

export function LanguageSwitch({ size = 'xs' }: { size?: 'xs' | 'sm' | 'md' }) {
  const { t } = useTranslation();
  const { setLanguage } = useAuth();
  const lang = currentLang();
  return (
    <SegmentedControl
      size={size}
      value={lang}
      onChange={(v) => void setLanguage(v as Lang)}
      aria-label={t('lang.label')}
      data-testid="language-switch"
      data={[
        { value: 'en', label: <span title={t('lang.enFull')}>{t('lang.en')}</span> },
        { value: 'uk', label: <span title={t('lang.ukFull')}>{t('lang.uk')}</span> },
      ]}
    />
  );
}
