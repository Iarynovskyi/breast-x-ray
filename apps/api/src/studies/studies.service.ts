import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

import { RISK_LABEL_UK } from '../analysis/risk';
import { studyLabel } from '../common/format';
import type { InputWarning, Prediction } from '../common/types';
import { levelOf } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { compareAnalyses } from '../dynamics/dynamics';
import { contradictingSentences, sentences } from '../report/contradictions';
import type { Analysis, Patient, Prisma, Study } from '../generated/prisma/client';
import { InferenceClient } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import { buildSummaryUk } from '../summary/summary';
import type {
  FindingDto,
  StudiesQueryDto,
  StudiesSummaryDto,
  StudyDetailDto,
  StudyListDto,
  StudyListItemDto,
  TriageDto,
} from './dto';
import { type CachedImage, ImageCache } from './image-cache';

export const STATUS_LABEL_UK: Record<string, string> = {
  received: 'Новий',
  analyzing: 'В обробці',
  done: 'Готово',
  unreliable: 'Ненадійний знімок',
  failed: 'Помилка',
};
const SOURCE_LABEL_UK: Record<string, string> = { dicom: 'Апарат', manual: 'Вручну' };
const NOT_FINDINGS = new Set(['No Finding', 'Support Devices']);

type StudyRow = Study & { patient: Patient; analysis: Analysis | null };

/** Номер з пошукового рядка: «431», «№0431», «П-0187», «п0187» -> {study?, patient?}. */
export function parseSearch(text: string): { studyNumber?: number; patientCode?: string } | null {
  const t = text.trim().replace(/\s+/g, '');
  const m = /^(п|p)?-?(?:№)?0*(\d{1,9})$/i.exec(t.replace(/^№/, ''));
  if (!m) return null;
  const n = Number(m[2]);
  const code = `П-${String(n).padStart(4, '0')}`;
  return m[1] ? { patientCode: code } : { studyNumber: n, patientCode: code };
}

@Injectable()
export class StudiesService {
  private readonly cache: ImageCache;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly inference: InferenceClient,
  ) {
    this.cache = new ImageCache(config.IMAGE_CACHE_MB * 1024 * 1024);
  }

  // ------------------------------------------------------------------ робочий список
  async list(q: StudiesQueryDto): Promise<StudyListDto> {
    const where: Prisma.StudyWhereInput =
      q.queue === 'unreliable' ? { status: 'unreliable' } : { status: { not: 'unreliable' } };
    if (q.risk) where.risk = q.risk;
    if (q.search) {
      const s = parseSearch(q.search);
      if (!s) return { items: [], total: 0, page: q.page, pageSize: q.pageSize };
      const or: Prisma.StudyWhereInput[] = [];
      if (s.studyNumber !== undefined) or.push({ number: s.studyNumber });
      if (s.patientCode) or.push({ patient: { code: s.patientCode } });
      where.OR = or;
    }
    // hideReviewed: рецензій у фазі 1 немає — фільтр приймається, але нічого не відсіює
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.study.count({ where }),
      this.prisma.study.findMany({
        where,
        include: { patient: true, analysis: true },
        orderBy: [{ sortRank: 'asc' }, { receivedAt: 'desc' }, { number: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.listItem(r)), total, page: q.page, pageSize: q.pageSize };
  }

  async summary(): Promise<StudiesSummaryDto> {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [byStatus, byRisk, last24h] = await this.prisma.$transaction([
      this.prisma.study.groupBy({ by: ['status'], _count: { _all: true }, orderBy: { status: 'asc' } }),
      this.prisma.study.groupBy({
        by: ['risk'],
        where: { status: { not: 'unreliable' } },
        _count: { _all: true },
        orderBy: { risk: 'asc' },
      }),
      this.prisma.study.count({ where: { receivedAt: { gte: since } } }),
    ]);
    const st = (s: string) => {
      const row = byStatus.find((r) => r.status === s);
      return typeof row?._count === 'object' ? (row._count._all ?? 0) : 0;
    };
    const rk = (r: string) => {
      const row = byRisk.find((x) => x.risk === r);
      return typeof row?._count === 'object' ? (row._count._all ?? 0) : 0;
    };
    const all = byStatus.reduce((n, r) => n + (typeof r._count === 'object' ? (r._count._all ?? 0) : 0), 0);
    return {
      main: all - st('unreliable'),
      unreliable: st('unreliable'),
      byRisk: { high: rk('high'), mid: rk('mid'), low: rk('low') },
      pending: st('received') + st('analyzing'),
      failed: st('failed'),
      last24h,
    };
  }

  private listItem(r: StudyRow): StudyListItemDto {
    const preds = (r.analysis?.predictions ?? []) as unknown as Prediction[];
    const findings: FindingDto[] = preds
      .filter((p) => !NOT_FINDINGS.has(p.name_en) && levelOf(p) !== 'unlikely')
      .sort(
        (a, b) =>
          (levelOf(b) === 'likely' ? 1 : 0) - (levelOf(a) === 'likely' ? 1 : 0) ||
          b.probability - a.probability,
      )
      .slice(0, 3)
      .map((p) => ({
        name_uk: p.name_uk,
        name_en: p.name_en,
        level: levelOf(p),
        probability: p.probability,
      }));
    return {
      id: r.id,
      number: r.number,
      numberLabel: studyLabel(r.number),
      patientCode: r.patient.code,
      receivedAt: r.receivedAt,
      studyDate: r.studyDate,
      source: r.source,
      sourceLabel: SOURCE_LABEL_UK[r.source] ?? r.source,
      status: r.status,
      statusLabel: STATUS_LABEL_UK[r.status] ?? r.status,
      risk: r.risk,
      riskLabel: r.risk ? RISK_LABEL_UK[r.risk] : null,
      triage: this.triage(r.analysis),
      findings,
      warningsCount: ((r.analysis?.inputWarnings ?? []) as unknown as InputWarning[]).length,
      warnings: (r.analysis?.inputWarnings ?? []) as unknown as InputWarning[],
      reviewed: false,
      hasPrevious: r.previousStudyId !== null,
      viewPosition: r.viewPosition,
    };
  }

  private triage(a: Analysis | null): TriageDto | null {
    if (!a || a.triageScore === null || a.triageThreshold === null || !a.triageDecision) return null;
    return {
      score: a.triageScore,
      threshold: a.triageThreshold,
      decision: a.triageDecision,
      targetSensitivity: a.triageTarget,
    };
  }

  // ------------------------------------------------------------------ картка
  private async row(id: string): Promise<StudyRow> {
    const r = await this.prisma.study.findUnique({
      where: { id },
      include: { patient: true, analysis: true },
    });
    if (!r) throw new NotFoundException('Дослідження не знайдено');
    return r;
  }

  async detail(id: string): Promise<StudyDetailDto> {
    const r = await this.row(id);
    const a = r.analysis;
    const prev = r.previousStudyId
      ? await this.prisma.study.findUnique({ where: { id: r.previousStudyId }, include: { analysis: true } })
      : null;
    const preds = (a?.predictions ?? []) as unknown as Prediction[];
    const warnings = (a?.inputWarnings ?? []) as unknown as InputWarning[];
    let dynamics: StudyDetailDto['dynamics'] = null;
    if (a && prev?.analysis) {
      dynamics = {
        previousUnreliable: prev.analysis.unreliable,
        ...compareAnalyses(preds, prev.analysis.predictions as unknown as Prediction[], {
          previousView: prev.analysis.viewPosition,
          currentView: a.viewPosition,
        }),
      };
    }
    return {
      ...this.listItem(r),
      error: r.error,
      analysis: a
        ? {
            modelVersion: a.modelVersion,
            thresholdMethod: a.thresholdMethod,
            processingMs: a.processingMs,
            createdAt: a.createdAt,
            predictions: preds,
            triage: this.triage(a),
            inputWarnings: warnings,
            unreliable: a.unreliable,
            oodScore: a.oodScore,
            image: { width: a.imageWidth, height: a.imageHeight },
            viewPosition: a.viewPosition,
            dicom: a.dicomInfo,
          }
        : null,
      summaryUk: a
        ? buildSummaryUk({
            predictions: preds,
            unreliable: a.unreliable,
            inputWarnings: warnings,
            risk: r.risk,
          })
        : null,
      reportEn: a
        ? {
            text: a.reportText,
            sentences: sentences(a.reportText),
            flaggedSentences: a.unreliable ? [] : contradictingSentences(a.reportText, preds),
            removedSentences: a.removedSentences as unknown[],
            note: 'Згенеровано моделлю, потребує перевірки',
          }
        : null,
      previous: prev
        ? {
            id: prev.id,
            number: prev.number,
            numberLabel: studyLabel(prev.number),
            receivedAt: prev.receivedAt,
            studyDate: prev.studyDate,
            status: prev.status,
            risk: prev.risk,
          }
        : null,
      dynamics,
    };
  }

  async ohifUrl(id: string): Promise<{ url: string }> {
    const r = await this.row(id);
    const url = new URL(this.config.OHIF_PUBLIC_URL);
    url.searchParams.set('StudyInstanceUIDs', r.studyInstanceUid);
    return { url: url.toString() };
  }

  // ------------------------------------------------------------------ зображення
  /** Інстанція для показу: та, що аналізувалась; до аналізу — та, яку аналізуватиме воркер. */
  private async instanceOf(r: StudyRow): Promise<string> {
    if (r.analysis) return r.analysis.instanceOrthancId;
    const inst = await this.orthanc.firstXrayInstance(r.orthancId);
    if (!inst) throw new UnprocessableEntityException('У дослідженні немає рентгенограми');
    return inst.instanceId;
  }

  async image(id: string): Promise<CachedImage> {
    const r = await this.row(id);
    const inst = await this.instanceOf(r);
    return this.cache.getOrCreate(`${inst}:render`, async () =>
      this.inference.render(await this.orthanc.instanceFile(inst)),
    );
  }

  async heatmap(id: string, classId: number): Promise<CachedImage> {
    const r = await this.row(id);
    const inst = await this.instanceOf(r);
    return this.cache.getOrCreate(`${inst}:mask:${classId}`, async () =>
      this.inference.heatmapMask(await this.orthanc.instanceFile(inst), classId),
    );
  }
}
