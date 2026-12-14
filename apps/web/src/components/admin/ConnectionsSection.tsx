import { Skeleton } from '@mantine/core';
import { useTranslation } from 'react-i18next';

import { useConnections } from '../../api/client';
import { timeLabel } from '../../lib/format';

function Row({ ok, title, detail }: { ok: boolean | null; title: string; detail: string }) {
  const { t } = useTranslation('admin');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0' }} data-testid="conn-row">
      <span
        aria-hidden
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          flex: '0 0 8px',
          background: ok === null ? 'var(--ms-faint)' : ok ? 'var(--ms-ok)' : 'var(--ms-high-fg)',
        }}
      />
      <span style={{ flex: '1 1 auto', fontWeight: 600 }}>
        {title}
        <span className="ms-visually-hidden">
          {ok === null ? t('conn.notConfigured') : ok ? t('conn.works') : t('conn.down')}
        </span>
      </span>
      <span style={{ color: 'var(--ms-muted)', fontSize: 13, textAlign: 'right', overflowWrap: 'anywhere' }}>
        {detail}
      </span>
    </div>
  );
}

export function ConnectionsSection() {
  const { t } = useTranslation('admin');
  const { data: c, isLoading } = useConnections();
  if (isLoading || !c) {
    return (
      <section aria-label={t('conn.title')} className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('conn.title')}</h2>
        <Skeleton height={150} />
      </section>
    );
  }
  const q = c.redis.ok ? c.redis.analysisQueue : null;
  const lang = c.pacs.resultsLang ?? 'en';
  return (
    <section aria-label={t('conn.title')} className="ms-admin-card">
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('conn.title')}</h2>
      <div>
        <Row
          ok={c.orthanc.ok}
          title={t('conn.orthanc')}
          detail={
            c.orthanc.ok
              ? t('conn.orthancValue', { aet: c.orthanc.aet, port: c.orthanc.dicomPort })
              : c.orthanc.error
          }
        />
        <Row
          ok={c.lastDeviceStudy !== null}
          title={t('conn.devices')}
          detail={
            c.lastDeviceStudy
              ? t('conn.lastDevice', {
                  number: c.lastDeviceStudy.numberLabel,
                  time: timeLabel(c.lastDeviceStudy.receivedAt),
                })
              : t('conn.noDevice')
          }
        />
        <Row
          ok={c.inference.ok}
          title={t('conn.model')}
          detail={
            c.inference.ok
              ? t('conn.modelValue', {
                  device: (c.inference.device ?? '').toUpperCase(),
                  queue: q ? (q.waiting ?? 0) + (q.active ?? 0) : '-',
                })
              : c.inference.error
          }
        />
        <Row
          ok={c.redis.ok}
          title={t('conn.redis')}
          detail={c.redis.ok ? t('conn.worksShort') : c.redis.error}
        />
        <Row ok={c.db.ok} title={t('conn.db')} detail={c.db.ok ? t('conn.worksShort') : c.db.error} />
        <Row
          ok={c.pacs.resultsToPacs === 'off' ? null : c.pacs.lastExport ? !c.pacs.lastExport.error : true}
          title={t('conn.pacs')}
          detail={`${t(`conn.mode.${c.pacs.resultsToPacs}`)}${c.pacs.destination ? ` · ${c.pacs.destination}` : t('conn.orthancOnly')}`}
        />
        <Row
          ok={null}
          title={t('conn.resultsLang')}
          detail={`${t(`common:lang.${lang === 'uk' ? 'ukFull' : 'enFull'}`)} (RESULTS_LANG=${lang})`}
        />
      </div>
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }} data-testid="pacs-note">
        {t('conn.pacsNote')}
        {c.pacs.lastExport?.error && t('conn.lastError', { error: c.pacs.lastExport.error })}
      </span>
      {c.lastStudy && (
        <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
          {t('conn.lastStudy', {
            number: c.lastStudy.numberLabel,
            time: timeLabel(c.lastStudy.receivedAt),
            source: c.lastStudy.source === 'manual' ? t('conn.sourceManual') : t('conn.sourceDevice'),
          })}
        </span>
      )}
    </section>
  );
}
