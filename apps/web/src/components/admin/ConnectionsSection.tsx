import { Skeleton } from '@mantine/core';

import { useConnections } from '../../api/client';
import { timeLabel } from '../../lib/format';

function Row({ ok, title, detail }: { ok: boolean | null; title: string; detail: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0' }} data-testid="conn-row">
      <span
        aria-hidden
        style={{
          width: 9,
          height: 9,
          borderRadius: '50%',
          flex: '0 0 9px',
          background: ok === null ? 'var(--ms-faint)' : ok ? 'var(--ms-ok)' : 'var(--ms-high-fg)',
        }}
      />
      <span style={{ flex: '1 1 auto', fontWeight: 600 }}>
        {title}
        <span className="ms-visually-hidden">
          {ok === null ? ' — не налаштовано' : ok ? ' — працює' : ' — недоступно'}
        </span>
      </span>
      <span style={{ color: 'var(--ms-muted)', fontSize: 13, textAlign: 'right' }}>{detail}</span>
    </div>
  );
}

const MODE_UK = {
  off: 'вимкнено',
  ai: 'одразу після аналізу (результат ШІ)',
  confirmed: 'після підтвердження лікарем',
};

/** Стан Orthanc, моделі, Redis і БД; DICOM-вузол; останнє дослідження; PACS — лише показ (зміна — у .env). */
export function ConnectionsSection() {
  const { data: c, isLoading } = useConnections();
  if (isLoading || !c) {
    return (
      <section aria-label="Підключення" className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Підключення</h2>
        <Skeleton height={150} />
      </section>
    );
  }
  const q = c.redis.ok ? c.redis.analysisQueue : null;
  return (
    <section aria-label="Підключення" className="ms-admin-card">
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Підключення</h2>
      <div>
        <Row
          ok={c.orthanc.ok}
          title="DICOM-вузол (Orthanc)"
          detail={c.orthanc.ok ? `AE ${c.orthanc.aet} · порт ${c.orthanc.dicomPort}` : c.orthanc.error}
        />
        <Row
          ok={c.lastDeviceStudy !== null}
          title="Знімки з апаратів"
          detail={
            c.lastDeviceStudy
              ? `останній ${c.lastDeviceStudy.numberLabel} о ${timeLabel(c.lastDeviceStudy.receivedAt)}`
              : 'ще не надходили'
          }
        />
        <Row
          ok={c.inference.ok}
          title="Сервіс моделі"
          detail={
            c.inference.ok
              ? `${(c.inference.device ?? '').toUpperCase()} · черга ${q ? (q.waiting ?? 0) + (q.active ?? 0) : '—'}`
              : c.inference.error
          }
        />
        <Row ok={c.redis.ok} title="Redis (черги, сесії)" detail={c.redis.ok ? 'працює' : c.redis.error} />
        <Row ok={c.db.ok} title="База даних" detail={c.db.ok ? 'працює' : c.db.error} />
        <Row
          ok={c.pacs.resultsToPacs === 'off' ? null : c.pacs.lastExport ? !c.pacs.lastExport.error : true}
          title="Повернення результатів у PACS"
          detail={`${MODE_UK[c.pacs.resultsToPacs]}${c.pacs.destination ? ` · ${c.pacs.destination}` : ' · лише Orthanc / OHIF'}`}
        />
      </div>
      <span style={{ color: 'var(--ms-muted)', fontSize: 12 }} data-testid="pacs-note">
        Режим повернення результатів і адреса PACS змінюються лише в налаштуваннях сервера (.env:
        RESULTS_TO_PACS, PACS_DESTINATION) і діють після перезапуску api — тому тут лише показ.
        {c.pacs.lastExport?.error && ` Остання помилка: ${c.pacs.lastExport.error}`}
      </span>
      {c.lastStudy && (
        <span style={{ color: 'var(--ms-faint)', fontSize: 12 }}>
          Останнє дослідження в системі: {c.lastStudy.numberLabel} о {timeLabel(c.lastStudy.receivedAt)} (
          {c.lastStudy.source === 'manual' ? 'завантажено вручну' : 'з апарата'}).
        </span>
      )}
    </section>
  );
}
