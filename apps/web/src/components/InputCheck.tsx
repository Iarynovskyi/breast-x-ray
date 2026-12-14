import { useTranslation } from 'react-i18next';

import type { InputCheck as Check, Rate } from '../api/types';
import { intlLocale } from '../i18n';

function share(r: Rate | null | undefined): string {
  if (!r) return '-';
  const digits = r.rate >= 0.995 || r.rate === 0 ? 0 : 2;
  return new Intl.NumberFormat(intlLocale(), {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(r.rate);
}

export function InputCheck({ c }: { c: Check }) {
  const { t } = useTranslation('about');
  const nf = (v: number) => new Intl.NumberFormat(intlLocale()).format(v);
  const sets = Object.entries(c.notXray);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="input-check">
      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>{t('inputCheck.title')}</h3>
      <span style={{ color: 'var(--ms-text-soft)', fontSize: 13, lineHeight: 1.5 }}>
        {t('inputCheck.why', { arch: c.arch ?? '-' })}
      </span>
      <dl className="ms-dl">
        <dt>{t('inputCheck.xray')}</dt>
        <dd data-testid="input-check-xray">
          {t('inputCheck.xrayValue', {
            hardClean: share(c.xray.hardClean),
            hardPhoto: share(c.xray.hardPhoto),
            softClean: share(c.xray.softClean),
            softPhoto: share(c.xray.softPhoto),
          })}
        </dd>
        {sets.length > 0 && (
          <>
            <dt>{t('inputCheck.notXray')}</dt>
            <dd data-testid="input-check-not-xray">
              {sets
                .map(([key, r]) =>
                  t('inputCheck.item', {
                    name: t(`inputCheck.sets.${key}`, { defaultValue: key }),
                    rate: share(r),
                    n: r.n === null ? '-' : nf(r.n),
                  }),
                )
                .join('; ')}
            </dd>
          </>
        )}
      </dl>
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('inputCheck.note')}</span>
    </div>
  );
}
