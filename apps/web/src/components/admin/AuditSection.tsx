import { Button, Pagination, Select, Skeleton, Table, TextInput } from '@mantine/core';
import { useState } from 'react';

import { auditCsvUrl, useAudit } from '../../api/client';
import type { AuditFilters } from '../../api/types';
import { ACTION_UK, auditSummary } from '../../lib/audit';
import { dateTimeLabel } from '../../lib/format';

const PAGE = 25;

/** Журнал дій: фільтри (користувач, дія, дата, дослідження), пагінація, експорт CSV (експорт — теж у журнал). */
export function AuditSection() {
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
    <section aria-label="Журнал дій" className="ms-admin-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Журнал дій</h2>
        <Button component="a" size="xs" variant="outline" href={auditCsvUrl(filters)} download>
          Експорт CSV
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
          label="Користувач"
          placeholder="логін"
          value={draft.login ?? ''}
          onChange={(e) => setDraft({ ...draft, login: e.currentTarget.value })}
          w={140}
        />
        <Select
          size="xs"
          label="Дія"
          placeholder="усі"
          clearable
          searchable
          data={Object.entries(ACTION_UK).map(([value, label]) => ({ value, label }))}
          value={draft.action ?? null}
          onChange={(v) => setDraft({ ...draft, action: v ?? undefined })}
          w={210}
        />
        <TextInput
          size="xs"
          label="Дослідження"
          placeholder="№0431"
          value={draft.study ?? ''}
          onChange={(e) => setDraft({ ...draft, study: e.currentTarget.value })}
          w={110}
        />
        <TextInput
          size="xs"
          type="date"
          label="Від"
          value={draft.from ?? ''}
          onChange={(e) => setDraft({ ...draft, from: e.currentTarget.value || undefined })}
        />
        <TextInput
          size="xs"
          type="date"
          label="До"
          value={draft.to ?? ''}
          onChange={(e) => setDraft({ ...draft, to: e.currentTarget.value || undefined })}
        />
        <Button size="xs" type="submit" loading={isFetching}>
          Застосувати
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
          Скинути
        </Button>
      </form>
      {isLoading ? (
        <Skeleton height={240} />
      ) : !data?.items.length ? (
        <span style={{ color: 'var(--ms-muted)' }}>Записів за цими умовами немає.</span>
      ) : (
        <Table.ScrollContainer minWidth={720}>
          <Table verticalSpacing={4} fz="sm" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Час</Table.Th>
                <Table.Th>Користувач</Table.Th>
                <Table.Th>Дія</Table.Th>
                <Table.Th>Подробиці</Table.Th>
                <Table.Th>IP</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.items.map((r) => (
                <Table.Tr key={r.id} data-testid="audit-row">
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{dateTimeLabel(r.at)}</Table.Td>
                  <Table.Td>{r.login ?? <span style={{ color: 'var(--ms-muted)' }}>система</span>}</Table.Td>
                  <Table.Td>{ACTION_UK[r.action] ?? r.action}</Table.Td>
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
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>Усього {data.total}</span>
          <Pagination
            size="sm"
            total={pages}
            value={page}
            onChange={setPage}
            getControlProps={(c) => ({
              'aria-label':
                c === 'previous'
                  ? 'Попередня сторінка'
                  : c === 'next'
                    ? 'Наступна сторінка'
                    : c === 'first'
                      ? 'Перша сторінка'
                      : 'Остання сторінка',
            })}
            getItemProps={(p) => ({ 'aria-label': `Сторінка ${p}` })}
          />
        </div>
      )}
    </section>
  );
}
