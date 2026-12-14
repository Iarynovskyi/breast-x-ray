import { Skeleton, Table } from '@mantine/core';
import { useTranslation } from 'react-i18next';

import { useAbout } from '../api/client';
import { LowAccuracyBadge } from '../components/badges';
import { Disclaimer } from '../components/Disclaimer';
import { InputCheck } from '../components/InputCheck';
import { RadiologistMetrics } from '../components/RadiologistMetrics';
import { intlLocale } from '../i18n';
import { className, classNameLower, num } from '../lib/format';
import { levelRuleText, riskRuleText } from '../lib/rules';

const CLASSES = [
  'Atelectasis',
  'Cardiomegaly',
  'Consolidation',
  'Edema',
  'Enlarged Cardiomediastinum',
  'Fracture',
  'Lung Lesion',
  'Lung Opacity',
  'No Finding',
  'Pleural Effusion',
  'Pleural Other',
  'Pneumonia',
  'Pneumothorax',
  'Support Devices',
];

const COMPONENTS = ['orthanc', 'ohif', 'nest', 'db', 'react', 'torch', 'dicom', 'pdfmake', 'inter', 'qrcode'];
const DATASETS = ['mimic', 'chexpert', 'nih'];

const f3 = (x: number | null | undefined) => (typeof x === 'number' ? num(x, 3) : '-');

export function AboutPage() {
  const { t } = useTranslation('about');
  const { data: a, isLoading } = useAbout();
  const m = a?.model;
  const low = new Set(a?.lowAccuracy?.classes ?? []);
  const nf = (v: number) => new Intl.NumberFormat(intlLocale()).format(v);
  const images = (n?: number | null) => (n ? t('images', { count: n, n: nf(n) }) : '');
  return (
    <>
      <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{t('title')}</h1>
        <span style={{ color: 'var(--ms-muted)' }}>{t('subtitle')}</span>
      </header>

      <div
        role="note"
        style={{
          background: 'var(--ms-high-card)',
          border: '1px solid var(--ms-high-bd)',
          borderRadius: 12,
          padding: '14px 18px',
          lineHeight: 1.55,
        }}
      >
        <b>{t('notDevice.title')}</b> {t('notDevice.text')}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <section aria-label={t('model.title')} className="ms-admin-card" style={{ flex: '1 1 400px' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('model.title')}</h2>
          {isLoading ? (
            <Skeleton height={160} />
          ) : (
            <dl className="ms-dl" data-testid="about-model">
              <dt>{t('model.version')}</dt>
              <dd>{a?.version ?? '-'}</dd>
              <dt>{t('model.classifier')}</dt>
              <dd>
                {m
                  ? t('model.classifierValue', {
                      arch: m.arch ?? '-',
                      params: m.paramsM ? num(m.paramsM, 2) : '-',
                    })
                  : t('model.unavailable')}
              </dd>
              <dt>{t('model.bundle')}</dt>
              <dd style={{ overflowWrap: 'anywhere' }}>
                {m ? `${m.run ?? '-'} · md5 ${m.md5 ?? '-'}` : '-'}
              </dd>
              <dt>{t('model.report')}</dt>
              <dd>{m?.nlpDecoder ? t('model.reportValue', { decoder: m.nlpDecoder }) : '-'}</dd>
            </dl>
          )}
          {m?.radiologist && <RadiologistMetrics r={m.radiologist} />}
          {m?.inputCheck && <InputCheck c={m.inputCheck} />}
          {!isLoading && (
            <>
              <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>{t('model.autoTitle')}</h3>
              <dl className="ms-dl" data-testid="about-auto-metrics">
                <dt>{t('model.aurocVal')}</dt>
                <dd>
                  {f3(m?.valMacroAuroc)} {images(m?.valImages)}
                </dd>
                <dt>{t('model.aurocTest')}</dt>
                <dd>
                  {f3(m?.testMacroAuroc)} {images(m?.testImages)}
                </dd>
                <dt>{t('model.aurocNih')}</dt>
                <dd>
                  {f3(m?.nihMacroAuroc10)} {images(m?.nihImages)}
                </dd>
              </dl>
            </>
          )}
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('model.aurocHint')}</span>
        </section>

        <section aria-label={t('limits.title')} className="ms-admin-card" style={{ flex: '1 1 400px' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('limits.title')}</h2>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            <li>{t('limits.frontal')}</li>
            <li>
              {t('limits.data', {
                nih: f3(m?.radiologist?.nih?.macroAuroc10 ?? m?.nihMacroAuroc10),
                test: f3(m?.testMacroAuroc),
              })}
            </li>
            <li>{t('limits.labels')}</li>
            <li>{t('limits.photo')}</li>
            <li>{t('limits.text')}</li>
            {a?.rules && (
              <li data-testid="about-level-rule">
                <b>{t('rules.levels')}</b> {levelRuleText(a.rules.level)}
              </li>
            )}
            {a?.rules && (
              <li data-testid="about-risk-rule">
                <b>{t('rules.risk')}</b> {riskRuleText(a.rules.risk)}
              </li>
            )}
            {low.size > 0 && (
              <li data-testid="about-low-accuracy">
                <b>{t('lowAccuracy.title')}</b>{' '}
                {t('lowAccuracy.text', {
                  auroc: num(a?.lowAccuracy?.auroc ?? 0.75, 2),
                  list: [...low]
                    .map((en) => {
                      const acc = a?.lowAccuracy?.perClass?.[en];
                      return acc
                        ? t('lowAccuracy.item', {
                            name: classNameLower(en),
                            auroc: num(acc.auroc, 2),
                            source: t(`common:accuracySource.${acc.source}`),
                          })
                        : classNameLower(en);
                    })
                    .join('; '),
                })}
              </li>
            )}
            {a?.lowAccuracy && (
              <li data-testid="about-accuracy-sources">
                {t('lowAccuracy.sources', { min: a.lowAccuracy.minPositives ?? 10 })}
              </li>
            )}
          </ul>
          <details>
            <summary style={{ cursor: 'pointer' }}>{t('classes')}</summary>
            <Table fz="sm" mt={8} data-testid="about-classes">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('classTable.name')}</Table.Th>
                  <Table.Th />
                  <Table.Th style={{ textAlign: 'right' }}>{t('classTable.radiologists')}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{t('classTable.test')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {CLASSES.map((en) => {
                  const rad = m?.radiologist?.chexpert?.perClass[en];
                  return (
                    <Table.Tr key={en}>
                      <Table.Td>{className(en)}</Table.Td>
                      <Table.Td style={{ color: 'var(--ms-muted)' }}>{en}</Table.Td>
                      <Table.Td
                        style={{ textAlign: 'right' }}
                        title={
                          rad?.outsideMacro
                            ? t('classTable.outsideMacro', { n: rad.positives ?? 0 })
                            : undefined
                        }
                      >
                        {f3(rad?.auroc)}
                        {rad?.outsideMacro ? '*' : ''}
                      </Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>
                        {low.has(en) && (
                          <LowAccuracyBadge
                            auroc={a?.lowAccuracy?.perClass?.[en]?.auroc}
                            source={a?.lowAccuracy?.perClass?.[en]?.source}
                          />
                        )}{' '}
                        {f3(m?.perClassTest?.[en])}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
            {m?.radiologist?.chexpert &&
              Object.values(m.radiologist.chexpert.perClass).some((c) => c.outsideMacro) && (
                <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
                  *{' '}
                  {t('classTable.outsideMacro', {
                    n:
                      Object.values(m.radiologist.chexpert.perClass).find((c) => c.outsideMacro)?.positives ??
                      0,
                  })}
                </span>
              )}
          </details>
        </section>
      </div>

      <section aria-label={t('licenses')} className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{t('datasets.title')}</h2>
        <Table.ScrollContainer minWidth={640}>
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('datasets.colName')}</Table.Th>
                <Table.Th>{t('datasets.colTerms')}</Table.Th>
                <Table.Th>{t('datasets.colUse')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {DATASETS.map((id) => (
                <Table.Tr key={id}>
                  <Table.Td style={{ fontWeight: 600 }}>{t(`datasets.${id}.name`)}</Table.Td>
                  <Table.Td>{t(`datasets.${id}.terms`)}</Table.Td>
                  <Table.Td style={{ color: 'var(--ms-text-soft)' }}>{t(`datasets.${id}.use`)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <h2 style={{ margin: '8px 0 0', fontSize: 16, fontWeight: 700 }}>{t('components.title')}</h2>
        <Table.ScrollContainer minWidth={640}>
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('components.colName')}</Table.Th>
                <Table.Th>{t('components.colLicense')}</Table.Th>
                <Table.Th>{t('components.colWhy')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {COMPONENTS.map((id) => (
                <Table.Tr key={id}>
                  <Table.Td style={{ fontWeight: 600 }}>{t(`components.${id}.name`)}</Table.Td>
                  <Table.Td>{t(`components.${id}.license`)}</Table.Td>
                  <Table.Td style={{ color: 'var(--ms-text-soft)' }}>{t(`components.${id}.why`)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>{t('licensesNote')}</span>
      </section>
      <Disclaimer />
    </>
  );
}
