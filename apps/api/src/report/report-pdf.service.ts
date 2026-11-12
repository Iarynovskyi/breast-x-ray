import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import pdfmake from 'pdfmake';
import { decompress } from 'wawoff2';

import { RISK_LABEL_UK } from '../analysis/risk';
import { type AuditActor, AuditService } from '../audit/audit.service';
import { studyLabel } from '../common/format';
import type { Prediction } from '../common/types';
import { levelOf } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import { StudiesService } from '../studies/studies.service';
import { SUMMARY_NOTE_UK } from '../summary/summary';
import { reportImage, reportOverlay } from './pdf-images';

export const PDF_DISCLAIMER = 'Не є медичним виробом. Остаточне рішення приймає лікар.';

const LEVEL_UK: Record<string, string> = {
  likely: 'ймовірно',
  possible: 'можливо',
  unlikely: 'малоймовірно',
};
const VERDICT_UK: Record<string, string> = { agree: 'згоден', disagree: 'не згоден' };
const SOURCE_UK: Record<string, string> = { dicom: 'апарат (DICOM)', manual: 'вручну' };
const VIEW_UK: Record<string, string> = {
  PA: 'PA (задньо-передня)',
  AP: 'AP (передньо-задня)',
  LL: 'бічна',
  LATERAL: 'бічна',
};

const C = {
  text: '#1B2430',
  muted: '#5B6676',
  line: '#D5DBE3',
  high: '#B42318',
  mid: '#8A5A00',
  low: '#1E7F4F',
};

/** Шрифт Inter з кирилицею (npm inter-ui, woff2 -> TTF у пам'яті; без інтернету і без системних шрифтів). */
let fontsReady: Promise<void> | null = null;
function ensureFonts(): Promise<void> {
  fontsReady ??= (async () => {
    const dir = join(dirname(require.resolve('inter-ui/package.json')), 'web');
    // Uint8Array, а не Buffer: pdfkit перевіряє instanceof Uint8Array (Buffer з іншого контексту, як у Jest, не пройде)
    const ttf = async (f: string) => new Uint8Array(await decompress(readFileSync(join(dir, f))));
    // послідовно: декодер woff2 (wasm) не розрахований на паралельні виклики
    const regular = await ttf('Inter-Regular.woff2');
    const bold = await ttf('Inter-SemiBold.woff2');
    const italic = await ttf('Inter-Italic.woff2');
    const boldItalic = await ttf('Inter-SemiBoldItalic.woff2');
    pdfmake.setFonts({ Inter: { normal: regular, bold, italics: italic, bolditalics: boldItalic } });
    // документ будується лише з власних даних: жодних звернень до мережі чи файлів з визначення документа
    pdfmake.setUrlAccessPolicy(() => false);
    pdfmake.setLocalAccessPolicy(() => false);
  })();
  return fontsReady;
}

export interface PdfResult {
  buffer: Buffer;
  filename: string;
  reportId: string;
}

@Injectable()
export class ReportPdfService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly studies: StudiesService,
    private readonly orthanc: OrthancClient,
    private readonly audit: AuditService,
  ) {}

  private dt(d: Date): string {
    return d.toLocaleString('uk-UA', {
      timeZone: this.config.HOSPITAL_TZ,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  /** Ім'я та PatientID — лише з PDF_PATIENT_DETAILS=true, читаються з Orthanc зараз і ніде не зберігаються. */
  private async patientDetails(orthancId: string): Promise<{ name: string; id: string } | null> {
    if (!this.config.PDF_PATIENT_DETAILS) return null;
    const st = await this.orthanc.study(orthancId);
    const tags = st.PatientMainDicomTags ?? {};
    return {
      name: (tags.PatientName ?? '').replace(/\^+/g, ' ').trim() || '—',
      id: (tags.PatientID ?? '').trim() || '—',
    };
  }

  async build(
    studyId: string,
    heatmapClass: number | null,
    by: AuditActor,
    ip: string | null,
  ): Promise<PdfResult> {
    const s = await this.prisma.study.findUnique({
      where: { id: studyId },
      include: { patient: true, analysis: true, review: { include: { verdicts: true, confirmedBy: true } } },
    });
    if (!s) throw new NotFoundException('Дослідження не знайдено');
    const r = s.review;
    if (s.status !== 'reviewed' || !r?.confirmedAt) {
      throw new ConflictException('PDF доступний лише для дослідження з підтвердженим висновком');
    }
    const a = s.analysis;
    const preds = ((a?.predictions ?? []) as unknown as Prediction[])
      .slice()
      .sort((x, y) => y.probability - x.probability);
    const heat = heatmapClass === null ? null : preds.find((p) => p.id === heatmapClass);
    if (heatmapClass !== null && (!heat || !a))
      throw new BadRequestException('Немає такого стану для теплової карти');

    await ensureFonts();
    const reportId = randomUUID();
    const generatedAt = new Date();
    const patient = await this.patientDetails(s.orthancId);

    // ------------------------------------------------------------ зображення
    const images: unknown[] = [];
    if (a) {
      const render = (await this.studies.image(s.id)).body;
      images.push({
        stack: [
          { image: `data:image/png;base64,${reportImage(render).toString('base64')}`, fit: [150, 150] },
          { text: 'Знімок', style: 'caption' },
        ],
        width: 210,
      });
      if (heat) {
        const mask = (await this.studies.heatmap(s.id, heat.id)).body;
        images.push({
          stack: [
            {
              image: `data:image/png;base64,${reportOverlay(render, mask).toString('base64')}`,
              fit: [150, 150],
            },
            { text: `Теплова карта: ${heat.name_uk.toLowerCase()} (Grad-CAM)`, style: 'caption' },
          ],
          width: 210,
        });
      }
    }

    // ------------------------------------------------------------ таблиця станів
    const verdicts = new Map(r.verdicts.map((v) => [v.classId, v]));
    const levelColor = (l: string) => (l === 'likely' ? C.high : l === 'possible' ? C.mid : C.muted);
    const table = preds.map((p) => {
      const lvl = levelOf(p);
      const v = verdicts.get(p.id);
      return [
        { text: p.name_uk },
        { text: LEVEL_UK[lvl], color: levelColor(lvl), bold: lvl !== 'unlikely' },
        { text: `${Math.round(p.probability * 100)}%`, color: C.muted, alignment: 'right' },
        { text: v ? VERDICT_UK[v.verdict] : '—', bold: v?.verdict === 'disagree' },
        { text: v?.comment ?? '', color: C.muted, fontSize: 8 },
      ];
    });

    const risk = s.risk;
    const triage =
      a && a.triageScore !== null && a.triageThreshold !== null
        ? `бал ${a.triageScore.toFixed(2)}, поріг «можна відкласти» ${a.triageThreshold.toFixed(2)}` +
          (a.triageTarget ? ` (чутливість ${Math.round(a.triageTarget * 100)}%)` : '')
        : '';
    const riskText = a?.unreliable
      ? 'ненадійний знімок — модель не оцінювала'
      : risk
        ? `${RISK_LABEL_UK[risk]}${triage ? `; ${triage}` : ''}`
        : 'немає (аналіз не вдався, перегляд без моделі)';

    const info = (label: string, value: string) => [
      { text: label, color: C.muted },
      { text: value, bold: true },
    ];
    const studyAt = s.studyDate ?? s.receivedAt;
    const doc = {
      pageSize: 'A4',
      pageMargins: [40, 36, 40, 66],
      info: {
        title: `MediScan — дослідження ${studyLabel(s.number)}`,
        author: 'MediScan',
        subject: 'Висновок рентгенограми грудної клітки',
        creator: 'MediScan',
        producer: 'MediScan',
      },
      defaultStyle: { font: 'Inter', fontSize: 9.5, color: C.text, lineHeight: 1.15 },
      styles: {
        facility: { fontSize: 13, bold: true },
        title: { fontSize: 11, color: C.muted },
        h2: { fontSize: 11, bold: true, margin: [0, 9, 0, 4] },
        caption: { fontSize: 8, color: C.muted, margin: [0, 3, 0, 0] },
        th: { bold: true, color: C.muted, fontSize: 8.5 },
      },
      footer: (page: number, pages: number) => ({
        margin: [40, 10, 40, 0],
        stack: [
          {
            canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: C.line }],
          },
          {
            columns: [
              {
                text: `Модель: ${a?.modelVersion ?? '—'}, пороги ${a?.thresholdMethod ?? '—'}`,
                fontSize: 7.5,
                color: C.muted,
              },
              {
                text: `сторінка ${page} з ${pages}`,
                alignment: 'right',
                fontSize: 7.5,
                color: C.muted,
                width: 80,
              },
            ],
            margin: [0, 4, 0, 0],
          },
          { text: `ID звіту: ${reportId}`, fontSize: 7.5, color: C.muted },
          { text: SUMMARY_NOTE_UK, fontSize: 7.5, color: C.muted },
          { text: PDF_DISCLAIMER, fontSize: 8, bold: true, color: C.text, margin: [0, 2, 0, 0] },
        ],
      }),
      content: [
        {
          columns: [
            {
              stack: [
                { text: this.config.FACILITY_NAME, style: 'facility' },
                { text: 'MediScan · висновок рентгенограми грудної клітки', style: 'title' },
              ],
            },
            {
              width: 170,
              alignment: 'right',
              stack: [
                { text: `Звіт від ${this.dt(generatedAt)}`, fontSize: 8.5, color: C.muted },
                { text: `ID ${reportId.slice(0, 8)}`, fontSize: 8.5, color: C.muted },
              ],
            },
          ],
        },
        {
          canvas: [{ type: 'line', x1: 0, y1: 6, x2: 515, y2: 6, lineWidth: 1, lineColor: C.line }],
          margin: [0, 0, 0, 8],
        },
        {
          layout: 'noBorders',
          table: {
            widths: [95, '*', 95, '*'],
            body: [
              [...info('Пацієнт (внутр. №)', s.patient.code), ...info('Дослідження', studyLabel(s.number))],
              [
                ...info('Дата знімка', this.dt(studyAt)),
                ...info(
                  'Проєкція',
                  s.viewPosition ? (VIEW_UK[s.viewPosition] ?? s.viewPosition) : 'не вказано',
                ),
              ],
              [
                ...info('Джерело', SOURCE_UK[s.source] ?? s.source),
                ...info('Надійшло', this.dt(s.receivedAt)),
              ],
              ...(patient
                ? [[...info('Пацієнт (DICOM)', patient.name), ...info('ID пацієнта', patient.id)]]
                : []),
            ],
          },
        },
        { text: 'Ризик сортування', style: 'h2' },
        {
          text: riskText,
          color: risk === 'high' ? C.high : risk === 'mid' ? C.mid : risk === 'low' ? C.low : C.text,
          bold: true,
        },
        ...(images.length ? [{ columns: images, columnGap: 20, margin: [0, 10, 0, 0] }] : []),
        { text: 'Стани: оцінка моделі і лікаря', style: 'h2' },
        preds.length
          ? {
              table: {
                headerRows: 1,
                widths: ['*', 70, 45, 60, 140],
                body: [
                  [
                    { text: 'Стан', style: 'th' },
                    { text: 'Рівень моделі', style: 'th' },
                    { text: 'Ймовірн.', style: 'th', alignment: 'right' },
                    { text: 'Лікар', style: 'th' },
                    { text: 'Коментар', style: 'th' },
                  ],
                  ...table,
                ],
              },
              layout: {
                hLineWidth: (i: number) => (i === 1 ? 0.8 : 0.3),
                vLineWidth: () => 0,
                hLineColor: () => C.line,
                paddingTop: () => 1.5,
                paddingBottom: () => 1.5,
              },
            }
          : { text: 'Результатів моделі немає (аналіз не вдався).', color: C.muted },
        {
          text: 'Рівень визначається порогом моделі для кожного стану; відсоток — калібрована ймовірність.',
          style: 'caption',
        },
        { text: 'Висновок лікаря', style: 'h2' },
        { text: r.conclusion ?? '', preserveLeadingSpaces: true },
        {
          margin: [0, 14, 0, 0],
          table: {
            widths: ['*'],
            body: [
              [
                {
                  text: `Підтвердив: ${r.confirmedBy?.login ?? '—'} · ${this.dt(r.confirmedAt)}`,
                  bold: true,
                  fillColor: '#EEF6F1',
                  color: C.low,
                  margin: [6, 4, 6, 4],
                },
              ],
            ],
          },
          layout: 'noBorders',
        },
      ],
    };

    const buffer = await pdfmake.createPdf(doc).getBuffer();
    await this.audit.record({
      action: 'pdf_exported',
      user: by,
      objectType: 'study',
      objectId: s.id,
      details: {
        number: s.number,
        reportId,
        heatmapClass: heat?.name_en ?? null,
        patientDetails: Boolean(patient),
        bytes: buffer.length,
      },
      ip,
    });
    return {
      buffer,
      reportId,
      filename: `mediscan-${String(s.number).padStart(4, '0')}-${reportId.slice(0, 8)}.pdf`,
    };
  }
}
