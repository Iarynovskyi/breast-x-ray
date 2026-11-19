import { Skeleton, Table } from '@mantine/core';

import { useAbout } from '../api/client';
import { LowAccuracyBadge } from '../components/badges';
import { Disclaimer } from '../components/Disclaimer';

/** 14 станів моделі (CheXpert) українською. */
const CLASSES: [string, string][] = [
  ['Atelectasis', 'Ателектаз'],
  ['Cardiomegaly', 'Кардіомегалія'],
  ['Consolidation', 'Консолідація'],
  ['Edema', 'Набряк легень'],
  ['Enlarged Cardiomediastinum', 'Розширення середостіння'],
  ['Fracture', 'Перелом'],
  ['Lung Lesion', 'Ураження легень'],
  ['Lung Opacity', 'Затемнення в легенях'],
  ['No Finding', 'Без патологій'],
  ['Pleural Effusion', 'Плевральний випіт'],
  ['Pleural Other', 'Інші плевральні патології'],
  ['Pneumonia', 'Пневмонія'],
  ['Pneumothorax', 'Пневмоторакс'],
  ['Support Devices', 'Медичні пристрої'],
];

/** Сторонні компоненти: назва, ліцензія, навіщо. */
const COMPONENTS: [string, string, string][] = [
  [
    'Orthanc',
    'GPLv3 (сервер), AGPL — плагіни',
    'DICOM-вузол і сховище знімків; запускається окремим контейнером без змін коду',
  ],
  ['OHIF Viewer', 'MIT', 'повноцінний DICOM-переглядач (плагін Orthanc)'],
  ['NestJS, Prisma, BullMQ', 'MIT / Apache-2.0', 'сервер застосунку, БД, черги'],
  ['PostgreSQL, Redis', 'PostgreSQL License / RSALv2-SSPLv1-AGPLv3 (Redis 8)', 'база даних, сесії й черги'],
  ['React, Mantine, Recharts, TanStack Query', 'MIT', 'інтерфейс, графіки'],
  ['PyTorch, ONNX Runtime, OpenCV', 'BSD-3 / MIT / Apache-2.0', 'інференс моделі'],
  ['pydicom, highdicom, pylibjpeg', 'MIT', 'читання й створення DICOM (SR, Secondary Capture)'],
  ['pdfmake', 'MIT', 'PDF-звіт'],
  ['Шрифт Inter', 'SIL Open Font License 1.1', 'інтерфейс, PDF, текст на Secondary Capture'],
  ['qrcode', 'MIT', 'QR-код для телефона (генерується локально)'],
];

const DATASETS: [string, string, string][] = [
  [
    'MIMIC-CXR-JPG v2.1.0 (PhysioNet)',
    'PhysioNet Credentialed Health Data License 1.5.0 / DUA',
    'основне навчання і валідація. Знімки й тексти звітів не поширюються; ваги — похідні, лише для локального використання в межах дипломної роботи',
  ],
  [
    'CheXpert-v1.0-small (Stanford)',
    'Stanford University School of Medicine CheXpert Dataset Research Use Agreement',
    'попереднє навчання; лише некомерційні дослідження, без поширення',
  ],
  [
    'NIH ChestX-ray14 (NIH Clinical Center)',
    'відкритий набір; потрібне посилання на Wang et al., CVPR 2017',
    'незалежна перевірка (10 спільних станів) і демо-дані цієї системи',
  ],
];

const f3 = (x: number | null | undefined) => (typeof x === 'number' ? x.toFixed(3) : '—');
const nf = new Intl.NumberFormat('uk-UA');

/** «Про систему»: версія, модель і її метрики, обмеження, ліцензії сторонніх компонентів і датасетів. */
export function AboutPage() {
  const { data: a, isLoading } = useAbout();
  const m = a?.model;
  const low = new Set(a?.lowAccuracy?.classes ?? []);
  const ukName = new Map(CLASSES);
  return (
    <>
      <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>Про систему</h1>
        <span style={{ color: 'var(--ms-muted)' }}>
          MediScan — ШІ-асистент для сортування рентгенограм грудної клітки. Бакалаврська дипломна робота.
        </span>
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
        <b>Не є медичним виробом.</b> Система не сертифікована і не ставить діагнозів. Вона допомагає
        впорядкувати чергу і показує, на що звернути увагу; остаточне рішення завжди приймає лікар. Результат
        ШІ може помилятися — зокрема пропустити патологію в знімку «можна відкласти».
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <section aria-label="Версія і модель" className="ms-admin-card" style={{ flex: '1 1 420px' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Версія і модель</h2>
          {isLoading ? (
            <Skeleton height={160} />
          ) : (
            <dl className="ms-dl" data-testid="about-model">
              <dt>Версія системи</dt>
              <dd>{a?.version ?? '—'}</dd>
              <dt>Класифікатор</dt>
              <dd>
                {m
                  ? `${m.arch ?? '—'}, ${m.paramsM ?? '—'} млн параметрів, 14 станів`
                  : 'сервіс моделі недоступний'}
              </dd>
              <dt>Пакет моделі</dt>
              <dd style={{ overflowWrap: 'anywhere' }}>
                {m ? `${m.run ?? '—'} · md5 ${m.md5 ?? '—'}` : '—'}
              </dd>
              <dt>Текст звіту (англ.)</dt>
              <dd>{m?.nlpDecoder ? `декодер ${m.nlpDecoder} (чернетка, потребує перевірки)` : '—'}</dd>
              <dt>Macro AUROC, MIMIC val</dt>
              <dd>
                {f3(m?.valMacroAuroc)} {m?.valImages ? `(${nf.format(m.valImages)} знімків)` : ''}
              </dd>
              <dt>Macro AUROC, MIMIC test</dt>
              <dd>
                {f3(m?.testMacroAuroc)} {m?.testImages ? `(${nf.format(m.testImages)} знімків)` : ''}
              </dd>
              <dt>Macro AUROC, NIH (10 станів)</dt>
              <dd>
                {f3(m?.nihMacroAuroc10)} {m?.nihImages ? `(${nf.format(m.nihImages)} знімків)` : ''}
              </dd>
            </dl>
          )}
          <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
            AUROC — здатність моделі ранжувати знімки з ознакою вище за знімки без неї (1.0 — ідеально, 0.5 —
            навмання); це не «точність» у відсотках.
          </span>
        </section>

        <section aria-label="Обмеження" className="ms-admin-card" style={{ flex: '1 1 420px' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Обмеження</h2>
          <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            <li>
              Лише фронтальні (PA / AP) рентгенограми грудної клітки дорослих. Бічні, інші ділянки й не
              рентген — позначаються як ненадійні.
            </li>
            <li>
              Дані навчання — MIMIC-CXR (відділення невідкладної допомоги, США) з вибірково збільшеною часткою
              рідкісних станів. На знімках інших апаратів і популяцій якість нижча (на NIH — 0.785 проти
              0.81).
            </li>
            <li>Мітки навчання видобуто з текстів звітів автоматично (CheXpert labeler) — вони шумні.</li>
            <li>
              Фото екрана телефоном гірші за DICOM: розмиття, муар і відблиски знижують якість; система
              попереджає про них.
            </li>
            <li>
              Текст моделі англійською — чернетка; речення, що суперечать її ж класифікації, позначаються.
            </li>
            {a?.levelRule && (
              // правило — з api (common/levels.ts), без копії в інтерфейсі
              <li data-testid="about-level-rule">
                <b>Рівні станів.</b> {a.levelRule}
              </li>
            )}
            {a?.riskRule && (
              // правило ризику — з api (analysis/risk.ts, ті самі константи, що й розрахунок)
              <li data-testid="about-risk-rule">
                <b>Ризик сортування.</b> {a.riskRule}
              </li>
            )}
            {low.size > 0 && (
              <li data-testid="about-low-accuracy">
                <b>Низька точність моделі</b> (AUROC на тестовій вибірці нижче{' '}
                {String(a?.lowAccuracy?.auroc ?? 0.75).replace('.', ',')}):{' '}
                {[...low].map((en) => (ukName.get(en) ?? en).toLowerCase()).join(', ')}. У картці ці стани
                позначені — оцінюйте їх за знімком, а не за рівнем.
              </li>
            )}
          </ul>
          <details>
            <summary style={{ cursor: 'pointer' }}>14 станів, які розпізнає модель</summary>
            <Table fz="sm" mt={8}>
              <Table.Tbody>
                {CLASSES.map(([en, uk]) => (
                  <Table.Tr key={en}>
                    <Table.Td>{uk}</Table.Td>
                    <Table.Td style={{ color: 'var(--ms-muted)' }}>{en}</Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      {low.has(en) && <LowAccuracyBadge hint={a?.lowAccuracy?.hint} />}{' '}
                      {f3(m?.perClassTest?.[en])}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </details>
        </section>
      </div>

      <section aria-label="Ліцензії" className="ms-admin-card">
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Датасети</h2>
        <Table.ScrollContainer minWidth={640}>
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Набір</Table.Th>
                <Table.Th>Умови</Table.Th>
                <Table.Th>Як використано</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {DATASETS.map(([n, l, u]) => (
                <Table.Tr key={n}>
                  <Table.Td style={{ fontWeight: 600 }}>{n}</Table.Td>
                  <Table.Td>{l}</Table.Td>
                  <Table.Td style={{ color: 'var(--ms-text-soft)' }}>{u}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <h2 style={{ margin: '8px 0 0', fontSize: 16, fontWeight: 700 }}>Сторонні компоненти</h2>
        <Table.ScrollContainer minWidth={640}>
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Компонент</Table.Th>
                <Table.Th>Ліцензія</Table.Th>
                <Table.Th>Навіщо</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {COMPONENTS.map(([n, l, u]) => (
                <Table.Tr key={n}>
                  <Table.Td style={{ fontWeight: 600 }}>{n}</Table.Td>
                  <Table.Td>{l}</Table.Td>
                  <Table.Td style={{ color: 'var(--ms-text-soft)' }}>{u}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <span style={{ color: 'var(--ms-muted)', fontSize: 12 }}>
          Повні тексти ліцензій — у пакетах компонентів (node_modules, site-packages) і в образах Docker.
        </span>
      </section>
      <Disclaimer />
    </>
  );
}
