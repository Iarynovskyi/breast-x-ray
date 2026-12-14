import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import pdfmake from 'pdfmake';
import { decompress } from 'wawoff2';

import { type AuditActor, AuditService } from '../audit/audit.service';
import { patientCodeLabel, studyLabel } from '../common/format';
import type { Prediction } from '../common/types';
import { levelForDisplay as levelOf, LIKELY_MIN_PROBABILITY } from '../common/levels';
import { relativeRisk, RELATIVE_MAX } from '../common/relative';
import { viewKey } from '../common/view';
import {
  className,
  classNameLower,
  DEFAULT_LANG,
  INTL_LOCALE,
  type Lang,
  percent,
  t,
  viewText,
} from '../i18n/messages';
import { InferenceClient } from '../inference/inference.client';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { OrthancClient } from '../orthanc/orthanc.client';
import { heatmapClassFor } from '../results/pacs-export.service';
import { templateConclusion, templateLangOf } from '../reviews/reviews.service';
import { contradictingSentences, sentences } from './contradictions';
import { PrismaService } from '../prisma/prisma.service';
import { StudiesService } from '../studies/studies.service';
import { summaryNote } from '../summary/summary';
import { reportImage, reportOverlay } from './pdf-images';
import { apiError } from '../common/api-error';

export function pdfDisclaimer(lang: Lang = DEFAULT_LANG): string {
  return t(lang, 'pdf.disclaimer');
}

const C = {
  text: '#1B2430',
  muted: '#5B6676',
  line: '#D5DBE3',
  high: '#B42318',
  mid: '#8A5A00',
  low: '#1E7F4F',
};

let fontsReady: Promise<void> | null = null;
function ensureFonts(): Promise<void> {
  fontsReady ??= (async () => {
    const dir = join(dirname(require.resolve('inter-ui/package.json')), 'web');
    const ttf = async (f: string) => new Uint8Array(await decompress(readFileSync(join(dir, f))));
    const regular = await ttf('Inter-Regular.woff2');
    const bold = await ttf('Inter-SemiBold.woff2');
    const italic = await ttf('Inter-Italic.woff2');
    const boldItalic = await ttf('Inter-SemiBoldItalic.woff2');
    pdfmake.setFonts({ Inter: { normal: regular, bold, italics: italic, bolditalics: boldItalic } });
    pdfmake.setUrlAccessPolicy(() => false);
    pdfmake.setLocalAccessPolicy(() => false);
  })();
  return fontsReady;
}

export type PdfKind = 'confirmed' | 'system';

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
    private readonly inference: InferenceClient,
  ) {}

  private dt(d: Date, lang: Lang = DEFAULT_LANG): string {
    return d.toLocaleString(INTL_LOCALE[lang], {
      timeZone: this.config.HOSPITAL_TZ,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private async patientDetails(orthancId: string): Promise<{ name: string; id: string } | null> {
    if (!this.config.PDF_PATIENT_DETAILS) return null;
    const st = await this.orthanc.study(orthancId);
    const tags = st.PatientMainDicomTags ?? {};
    return {
      name: (tags.PatientName ?? '').replace(/\^+/g, ' ').trim() || '-',
      id: (tags.PatientID ?? '').trim() || '-',
    };
  }

  async build(
    studyId: string,
    heatmapClass: number | null,
    by: AuditActor,
    ip: string | null,
    lang: Lang = DEFAULT_LANG,
    kind: PdfKind = 'confirmed',
  ): Promise<PdfResult> {
    const s = await this.prisma.study.findUnique({
      where: { id: studyId },
      include: { patient: true, analysis: true, review: { include: { verdicts: true, confirmedBy: true } } },
    });
    if (!s) throw new NotFoundException(apiError('STUDY_NOT_FOUND', 'Study not found'));
    const r = s.review;
    const system = kind === 'system';
    const confirmedAt = s.status === 'reviewed' && r?.confirmedAt ? r.confirmedAt : null;
    if (!system && !confirmedAt) {
      throw new ConflictException(
        apiError('PDF_NOT_CONFIRMED', 'The PDF is available only for a study with a confirmed conclusion'),
      );
    }
    if (system && confirmedAt) {
      throw new ConflictException(
        apiError(
          'PDF_ALREADY_CONFIRMED',
          'The conclusion is confirmed: export the physician’s report instead of the system report',
        ),
      );
    }
    const a = s.analysis;
    if (system && !a) {
      throw new ConflictException(
        apiError('PDF_NO_ANALYSIS', 'The system report needs a model analysis of the study'),
      );
    }
    const preds = ((a?.predictions ?? []) as unknown as Prediction[])
      .slice()
      .sort((x, y) => y.probability - x.probability);
    const chosen = heatmapClass === null ? null : preds.find((p) => p.id === heatmapClass);
    if (heatmapClass !== null && (!chosen || !a))
      throw new BadRequestException(apiError('PDF_BAD_HEATMAP_CLASS', 'No such condition for the heatmap'));
    const heat = chosen ?? (a ? heatmapClassFor(preds, system ? null : (r?.pacsHeatmapClass ?? null)) : null);

    await ensureFonts();
    const reportId = randomUUID();
    const generatedAt = new Date();
    const patient = await this.patientDetails(s.orthancId);

    const IMG = 118;
    const images: unknown[] = [];
    let heatShown: Prediction | null = null;
    if (a) {
      const render = (await this.studies.image(s.id)).body;
      images.push({
        width: IMG,
        stack: [
          { image: `data:image/png;base64,${reportImage(render).toString('base64')}`, fit: [IMG, IMG] },
          { text: t(lang, 'pdf.image'), style: 'caption' },
        ],
      });
      if (!heat) {
        images.push({
          width: IMG,
          text: t(lang, 'pdf.heatmapNone'),
          style: 'caption',
          margin: [0, 40, 0, 0],
        });
      } else {
        let mask: Buffer | null = null;
        try {
          mask = (await this.studies.heatmap(s.id, heat.id)).body;
        } catch (e) {
          if (!(e instanceof ServiceUnavailableException)) throw e;
        }
        if (mask) {
          heatShown = heat;
          images.push({
            width: IMG,
            stack: [
              {
                image: `data:image/png;base64,${reportOverlay(render, mask).toString('base64')}`,
                fit: [IMG, IMG],
              },
              {
                text: t(lang, 'pdf.heatmap', {
                  name: classNameLower(lang, heat.name_en),
                  pct: percent(lang, heat.probability),
                }),
                style: 'caption',
              },
            ],
          });
        } else {
          images.push({
            width: IMG,
            text: t(lang, 'pdf.heatmapUnavailable'),
            style: 'caption',
            margin: [0, 40, 0, 0],
          });
        }
      }
    }

    const verdictRows = system
      ? []
      : (r?.verdicts ?? []).map((v) => ({ classId: v.classId, verdict: v.verdict }));
    const asTemplate = templateConclusion(s, verdictRows, templateLangOf(r));
    const conclusion = system
      ? (templateConclusion(s, [], lang) ?? '')
      : r?.conclusion != null && asTemplate !== null && r.conclusion.trim() === asTemplate.trim()
        ? (templateConclusion(s, verdictRows, lang) ?? r.conclusion)
        : (r?.conclusion ?? '');
    const modelText = a && !a.unreliable ? (a.reportText ?? '').trim() : '';
    const flagged = new Set(modelText ? contradictingSentences(modelText, preds).map((f) => f.index) : []);
    const modelBlock = modelText
      ? [
          {
            unbreakable: true,
            stack: [
              { text: t(lang, 'pdf.modelReport'), style: 'h2' },
              {
                text: sentences(modelText).flatMap((sentence, i) =>
                  flagged.has(i)
                    ? [
                        { text: sentence, italics: true, color: C.muted },
                        {
                          text: ` (${t(lang, 'pdf.modelContradicts')})`,
                          italics: true,
                          color: C.muted,
                          fontSize: 7.5,
                        },
                        { text: ' ' },
                      ]
                    : [{ text: `${sentence} ` }],
                ),
                fontSize: 8.5,
              },
              { text: t(lang, 'pdf.modelReportNote'), style: 'caption' },
            ],
          },
        ]
      : [];

    const verdicts = new Map(system ? [] : (r?.verdicts ?? []).map((v) => [v.classId, v]));
    const levelColor = (p: Prediction, l: string) =>
      l === 'unlikely' ? C.muted : p.name_en === 'No Finding' ? C.low : l === 'likely' ? C.high : C.mid;
    const stats = (await this.inference.modelInfo().catch(() => null))?.classStats ?? null;
    const levelText = (p: Prediction, lvl: string) => {
      const base = t(lang, `level.${lvl}` as 'level.likely');
      if (lvl !== 'possible') return base;
      const x = relativeRisk(p.probability, stats?.[p.name_en]?.prevalence);
      if (x === null) return base;
      return `${base} · ${x >= RELATIVE_MAX ? t(lang, 'relative.max') : t(lang, 'relative.times', { x })}`;
    };
    const table = preds.map((p) => {
      const lvl = levelOf(p);
      const v = verdicts.get(p.id);
      const model = [
        { text: className(lang, p.name_en) },
        { text: levelText(p, lvl), color: levelColor(p, lvl), bold: lvl !== 'unlikely' },
        { text: percent(lang, p.probability), color: C.muted, alignment: 'right' },
      ];
      if (system) return model;
      return [
        ...model,
        {
          text: v ? t(lang, `verdict.${v.verdict}` as 'verdict.agree') : '-',
          bold: v?.verdict === 'disagree',
        },
        { text: v?.comment ?? '', color: C.muted, fontSize: 8 },
      ];
    });

    const decimal = (v: number) =>
      new Intl.NumberFormat(INTL_LOCALE[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
        v,
      );
    const risk = s.risk;
    const triage =
      a && a.triageScore !== null && a.triageThreshold !== null
        ? t(lang, 'pdf.riskScore', {
            score: decimal(a.triageScore),
            threshold: decimal(a.triageThreshold),
          }) + (a.triageTarget ? t(lang, 'pdf.riskSensitivity', { pct: percent(lang, a.triageTarget) }) : '')
        : '';
    const riskText = a?.unreliable
      ? t(lang, 'pdf.riskUnreliable')
      : risk
        ? `${t(lang, `risk.${risk}`)}${triage ? `; ${triage}` : ''}`
        : t(lang, 'pdf.riskNone');
    const legend = [
      t(lang, 'rule.level', { likely: percent(lang, LIKELY_MIN_PROBABILITY) }),
      a?.displayMethod && a.displayMethod !== 'risk' ? t(lang, 'rule.levelDisplay') : '',
      t(lang, 'rule.noFindingCap'),
      t(lang, 'rule.percent'),
    ]
      .filter(Boolean)
      .join(' ');

    const info = (label: string, value: string) => [
      { text: label, color: C.muted },
      { text: value, bold: true },
    ];
    const studyAt = s.studyDate ?? s.receivedAt;
    const systemBanner = system
      ? [
          {
            margin: [0, 0, 0, 8],
            layout: 'noBorders',
            table: {
              widths: ['*'],
              body: [
                [
                  {
                    fillColor: '#FDECEA',
                    margin: [8, 4, 8, 4],
                    stack: [
                      { text: t(lang, 'pdf.systemBanner'), bold: true, color: C.high, fontSize: 10.5 },
                      { text: t(lang, 'pdf.systemBannerNote'), color: C.high, fontSize: 8.5 },
                    ],
                  },
                ],
              ],
            },
          },
        ]
      : [];
    const conclusionBlock = system
      ? {
          unbreakable: true,
          stack: [
            { text: t(lang, 'pdf.systemDraft'), style: 'h2' },
            { text: conclusion || '-', preserveLeadingSpaces: true },
          ],
        }
      : {
          unbreakable: true,
          stack: [
            { text: t(lang, 'pdf.conclusion'), style: 'h2' },
            { text: conclusion, preserveLeadingSpaces: true },
            {
              margin: [0, 8, 0, 0],
              table: {
                widths: ['*'],
                body: [
                  [
                    {
                      text: t(lang, 'pdf.confirmed', {
                        login: r?.confirmedBy?.login ?? '-',
                        date: confirmedAt ? this.dt(confirmedAt, lang) : '-',
                      }),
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
    const doc = {
      pageSize: 'A4',
      pageMargins: [40, 36, 40, 70],
      info: {
        title: t(lang, system ? 'pdf.systemDocTitle' : 'pdf.docTitle', { number: studyLabel(s.number) }),
        author: 'MediScan',
        subject: t(lang, system ? 'pdf.systemSubject' : 'pdf.subject'),
        creator: 'MediScan',
        producer: 'MediScan',
      },
      ...(system
        ? {
            watermark: {
              text: t(lang, 'pdf.systemWatermark'),
              color: C.high,
              opacity: 0.1,
              bold: true,
              fontSize: 34,
            },
          }
        : {}),
      defaultStyle: { font: 'Inter', fontSize: 9.5, color: C.text, lineHeight: 1.15 },
      styles: {
        facility: { fontSize: 13, bold: true },
        title: { fontSize: 11, color: C.muted },
        h2: { fontSize: 11, bold: true, margin: [0, 9, 0, 4] },
        caption: { fontSize: 8, color: C.muted, margin: [0, 3, 0, 0] },
        th: { bold: true, color: C.muted, fontSize: 8.5 },
      },
      footer: (page: number, pages: number) => ({
        margin: [40, 8, 40, 0],
        stack: [
          {
            canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: C.line }],
          },
          {
            columns: [
              {
                text: t(lang, 'pdf.footerModel', {
                  model: a?.modelVersion ?? '-',
                  method: a?.thresholdMethod ?? '-',
                }),
                fontSize: 7.5,
                color: C.muted,
              },
              {
                text: t(lang, 'pdf.footerPage', { page, pages }),
                alignment: 'right',
                fontSize: 7.5,
                color: C.muted,
                width: 80,
              },
            ],
            margin: [0, 4, 0, 0],
          },
          { text: t(lang, 'pdf.footerId', { id: reportId }), fontSize: 7.5, color: C.muted },
          { text: summaryNote(lang), fontSize: 7.5, color: C.muted },
          ...(system
            ? [{ text: t(lang, 'pdf.systemWatermark') + '.', fontSize: 7.5, bold: true, color: C.high }]
            : []),
          { text: pdfDisclaimer(lang), fontSize: 8, bold: true, color: C.text, margin: [0, 2, 0, 0] },
        ],
      }),
      content: [
        {
          columns: [
            {
              stack: [
                { text: this.config.FACILITY_NAME, style: 'facility' },
                { text: t(lang, system ? 'pdf.systemTitle' : 'pdf.title'), style: 'title' },
              ],
            },
            {
              width: 170,
              alignment: 'right',
              stack: [
                {
                  text: t(lang, 'pdf.generated', { date: this.dt(generatedAt, lang) }),
                  fontSize: 8.5,
                  color: C.muted,
                },
                { text: `ID ${reportId.slice(0, 8)}`, fontSize: 8.5, color: C.muted },
              ],
            },
          ],
        },
        {
          canvas: [{ type: 'line', x1: 0, y1: 6, x2: 515, y2: 6, lineWidth: 1, lineColor: C.line }],
          margin: [0, 0, 0, 8],
        },
        ...systemBanner,
        {
          columns: [
            {
              width: '*',
              stack: [
                {
                  layout: 'noBorders',
                  table: {
                    widths: [92, '*'],
                    body: [
                      info(t(lang, 'pdf.patientCode'), patientCodeLabel(s.patient.code, lang)),
                      info(t(lang, 'pdf.study'), studyLabel(s.number)),
                      info(t(lang, 'pdf.studyDate'), this.dt(studyAt, lang)),
                      info(t(lang, 'pdf.view'), viewText(lang, viewKey(s.viewPosition, s.analysis))),
                      info(t(lang, 'pdf.source'), t(lang, `source.${s.source}` as 'source.dicom')),
                      info(t(lang, 'pdf.received'), this.dt(s.receivedAt, lang)),
                      ...(patient
                        ? [
                            info(t(lang, 'pdf.patientName'), patient.name),
                            info(t(lang, 'pdf.patientId'), patient.id),
                          ]
                        : []),
                    ],
                  },
                },
                { text: t(lang, system ? 'pdf.systemRisk' : 'pdf.risk'), style: 'h2' },
                {
                  text: riskText,
                  color: risk === 'high' ? C.high : risk === 'mid' ? C.mid : risk === 'low' ? C.low : C.text,
                  bold: true,
                },
              ],
            },
            ...(images.length ? [{ width: 'auto', columns: images, columnGap: 10 }] : []),
          ],
          columnGap: 16,
        },
        { text: t(lang, system ? 'pdf.systemStates' : 'pdf.states'), style: 'h2' },
        preds.length
          ? {
              table: {
                headerRows: 1,
                widths: system ? ['*', 190, 60] : ['*', 130, 40, 55, 105],
                body: [
                  [
                    { text: t(lang, 'pdf.colState'), style: 'th' },
                    { text: t(lang, 'pdf.colLevel'), style: 'th' },
                    { text: t(lang, 'pdf.colProb'), style: 'th', alignment: 'right' },
                    ...(system
                      ? []
                      : [
                          { text: t(lang, 'pdf.colDoctor'), style: 'th' },
                          { text: t(lang, 'pdf.colComment'), style: 'th' },
                        ]),
                  ],
                  ...table,
                ],
              },
              layout: {
                hLineWidth: (i: number) => (i === 1 ? 0.8 : 0.3),
                vLineWidth: () => 0,
                hLineColor: () => C.line,
                paddingTop: () => (system ? 1 : 1.5),
                paddingBottom: () => (system ? 1 : 1.5),
              },
            }
          : { text: t(lang, 'pdf.noResults'), color: C.muted },
        { text: legend, style: 'caption' },
        conclusionBlock,
        ...modelBlock,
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
        kind,
        heatmapClass: heatShown?.name_en ?? null,
        modelReport: Boolean(modelText),
        lang,
        patientDetails: Boolean(patient),
        bytes: buffer.length,
      },
      ip,
    });
    return {
      buffer,
      reportId,
      filename: `mediscan-${String(s.number).padStart(4, '0')}${system ? '-system' : ''}-${reportId.slice(0, 8)}.pdf`,
    };
  }
}
