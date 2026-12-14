import { useTranslation } from 'react-i18next';
import { AuditSection } from '../components/admin/AuditSection';
import { ConnectionsSection } from '../components/admin/ConnectionsSection';
import { ModelSection } from '../components/admin/ModelSection';
import { UsersSection } from '../components/admin/UsersSection';
import { Disclaimer } from '../components/Disclaimer';

export function AdminPage() {
  const { t } = useTranslation('admin');
  return (
    <>
      <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{t('title')}</h1>
        <span style={{ color: 'var(--ms-muted)' }}>{t('intro')}</span>
      </header>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 440px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <ModelSection />
        </div>
        <div style={{ flex: '1 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <ConnectionsSection />
          <UsersSection />
        </div>
      </div>
      <AuditSection />
      <Disclaimer />
    </>
  );
}
