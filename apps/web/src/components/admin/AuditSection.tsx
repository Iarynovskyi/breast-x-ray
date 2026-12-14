import { Button, Pagination, Select, Skeleton, Table, TextInput } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { auditCsvUrl, useAudit } from '../../api/client';
import type { AuditFilters } from '../../api/types';
import { AUDIT_ACTIONS, auditAction, auditSummary } from '../../lib/audit';
import { dateTimeLabel } from '../../lib/format';

const PAGE = 25;

export function AuditSection() {
  const { t } = useTranslation('admin');
  const [draft, setDraft] = useState<AuditFilters>({});
  const [filters, setFilters] = useState<AuditFilters>({});
  const [page, setPage] = useState(1);
  const { data, isLoading, isFetching } = useAudit(filters, page, PAGE);
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  const apply = () => {
    setFilters(draft);
    setPage(1);
  };
  return (
    <section aria-label={t('audit.title')} className="ms-admin-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('audit.title')}</h2>
        <Button
          component="a"
          size="xs"
          variant="outline"
          className="ms-btn-outline"
          href={auditCsvUrl(filters)}
          download
        >
          {t('audit.csv')}
        </Button>
      </div>
      <form
        style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <TextInput
          size="xs"
          label={t('audit.user')}
          placeholder={t('audit.loginPlaceholder')}
          value={draft.login ?? ''}
          onChange={(e) => setDraft({ ...draft, login: e.currentTarget.value })}
          w={140}
        />
        <Select
          size="xs"
          label={t('audit.action')}
          placeholder={t('audit.all')}
          clearable
          searchable
          data={AUDIT_ACTIONS.map((value) => ({ value, label: auditAction(value) }))}
          value={draft.action ?? null}
          onChange={(v) => setDraft({ ...draft, action: v ?? undefined })}
          w={210}
        />
        <TextInput
          size="xs"
          label={t('audit.study')}
          placeholder="№0431"
          value={draft.study ?? ''}
          onChange={(e) => setDraft({ ...draft, study: e.currentTarget.value })}
          w={110}
        />
        <TextInput
          size="xs"
          type="date"
          label={t('stats:period.from')}
          value={draft.from ?? ''}
          onChange={(e) => setDraft({ ...draft, from: e.currentTarget.value || undefined })}
        />
        <TextInput
          size="xs"
          type="date"
          label={t('stats:period.to')}
          value={draft.to ?? ''}
          onChange={(e) => setDraft({ ...draft, to: e.currentTarget.value || undefined })}
        />
        <Button size="xs" type="submit" loading={isFetching}>
          {t('audit.apply')}
        </Button>
        <Button
          size="xs"
          variant="subtle"
          onClick={() => {
            setDraft({});
            setFilters({});
            setPage(1);
          }}
        >
          {t('study:viewer.reset')}
        </Button>
      </form>
      {isLoading ? (
        <Skeleton height={240} />
      ) : !data?.items.length ? (
        <span style={{ color: 'var(--ms-muted)' }}>{t('audit.empty')}</span>
      ) : (
        <Table.ScrollContainer minWidth={720} type="native">
          <Table verticalSpacing={4} fz="sm" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('audit.time')}</Table.Th>
                <Table.Th>{t('audit.user')}</Table.Th>
                <Table.Th>{t('audit.action')}</Table.Th>
                <Table.Th>{t('audit.details')}</Table.Th>
                <Table.Th>IP</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.items.map((r) => (
                <Table.Tr key={r.id} data-testid="audit-row">
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{dateTimeLabel(r.at)}</Table.Td>
                  <Table.Td>
                    {r.login ?? <span style={{ color: 'var(--ms-muted)' }}>{t('audit.system')}</span>}
                  </Table.Td>
                  <Table.Td>{auditAction(r.action)}</Table.Td>
                  <Table.Td style={{ color: 'var(--ms-text-soft)' }}>{auditSummary(r)}</Table.Td>
                  <Table.Td style={{ color: 'var(--ms-muted)' }}>{r.ip ?? ''}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {data && data.total > PAGE && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            {t('audit.total', { count: data.total })}
          </span>
          <Pagination
            size="sm"
            total={pages}
            value={page}
            onChange={setPage}
            getControlProps={(c) => ({
              'aria-label':
                c === 'previous'
                  ? t('audit.prev')
                  : c === 'next'
                    ? t('audit.next')
                    : c === 'first'
                      ? t('audit.first')
                      : t('audit.last'),
            })}
            getItemProps={(p) => ({ 'aria-label': t('audit.page', { page: p }) })}
          />
        </div>
      )}
    </section>
  );
}
