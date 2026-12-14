import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { analysisError } from '../analysis/analysis-error';
import { riskPolicy, riskReason, strongByProbability } from '../analysis/risk';
import { type AuditActor, AuditService } from '../audit/audit.service';
import { studyLabel } from '../common/format';
import type { InputWarning, Prediction, Triage } from '../common/types';
import { coveredByCause, shownCauses } from '../common/hierarchy';
import { levelForDisplay as levelOf, levelForRisk, withLevels } from '../common/levels';
import { classQuality } from '../common/model-quality';
import { DemoTruthService } from '../demo/demo-truth.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { compareAnalyses } from '../dynamics/dynamics';
import { comparableAsPrevious } from '../dynamics/previous';
import { noFindingCapNote } from '../common/levels';
import { viewInfo } from '../common/view';
import { contradictingSentences, sentences } from '../report/contradictions';
import type { Analysis, Patient, Prisma, Review, Study, User } from '../generated/prisma/client';
import { InferenceClient, InferenceError } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import { buildSummary, summaryNote } from '../summary/summary';
import { DEFAULT_LANG, type Lang } from '../i18n/messages';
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
import { searchWhere } from './search';
import { apiError } from '../common/api-error';
import { warningReason } from '../common/warnings';
import { relativeRisk } from '../common/relative';

const NOT_FINDINGS = new Set(['No Finding', 'Support Devices']);
const MAX_FINDINGS = 3;

function affectsRisk(p: Prediction, policy: ReturnType<typeof riskPolicy>): boolean {
  if (NOT_FINDINGS.has(p.name_en)) return false;
  const lvl = levelForRisk(p);
  return (
    lvl === 'likely' ||
    (policy.critical.has(p.name_en) && lvl !== 'unlikely') ||
    strongByProbability(p, policy)
  );
}

type StudyRow = Study & {
  patient: Patient;
  analysis: Analysis | null;
  review: (Review & { lockedBy: User | null; confirmedBy: User | null }) | null;
};

const ROW_INCLUDE = {
  patient: true,
  analysis: true,
  review: { include: { lockedBy: true, confirmedBy: true } },
} as const;

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

@Injectable()
export class StudiesService {
  private readonly log = new Logger(StudiesService.name);

  private readonly cache: ImageCache;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly inference: InferenceClient,
    private readonly audit: AuditService,
    private readonly demoTruth: DemoTruthService,
  ) {
    this.cache = new ImageCache(config.IMAGE_CACHE_MB * 1024 * 1024);
  }

  async list(q: StudiesQueryDto, withResults = true): Promise<StudyListDto> {
    const where: Prisma.StudyWhereInput = { unreliable: q.queue === 'unreliable' };
    if (q.hideReviewed) where.status = { not: 'reviewed' };
    if (q.risk && withResults) where.risk = q.risk;
    if (q.search) {
      const s = searchWhere(q.search);
      if (!s) {
        const zero = { main: 0, unreliable: 0, byRisk: withResults ? { high: 0, mid: 0, low: 0 } : null };
        return { items: [], total: 0, page: q.page, pageSize: q.pageSize, counts: zero };
      }
      where.AND = [s];
    }
    const [total, rows] = await Promise.all([
      this.prisma.study.count({ where }),
      this.prisma.study.findMany({
        where,
        include: ROW_INCLUDE,
        orderBy: withResults
          ? [
              { sortRank: 'asc' },
              { analysis: { triageScore: { sort: 'desc', nulls: 'last' } } },
              { receivedAt: 'desc' },
              { number: 'desc' },
            ]
          : [{ receivedAt: 'desc' }, { number: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => (withResults ? this.listItem(r) : this.statusOnly(this.listItem(r)))),
      total,
      page: q.page,
      pageSize: q.pageSize,
      counts: await this.listCounts(q.search ? where.AND : undefined, withResults),
    };
  }

  private async listCounts(
    search: Prisma.StudyWhereInput['AND'] | undefined,
    withResults: boolean,
  ): Promise<StudyListDto['counts']> {
    const base: Prisma.StudyWhereInput = search ? { AND: search } : {};
    const [main, unreliable, byRisk] = await Promise.all([
      this.prisma.study.count({ where: { ...base, unreliable: false } }),
      this.prisma.study.count({ where: { ...base, unreliable: true } }),
      withResults
        ? this.prisma.study.groupBy({
            by: ['risk'],
            where: { ...base, unreliable: false, status: { not: 'reviewed' } },
            _count: { _all: true },
            orderBy: { risk: 'asc' },
          })
        : Promise.resolve(null),
    ]);
    const rk = (r: string) => {
      const row = byRisk?.find((x) => x.risk === r);
      return typeof row?._count === 'object' ? (row._count._all ?? 0) : 0;
    };
    return { main, unreliable, byRisk: byRisk ? { high: rk('high'), mid: rk('mid'), low: rk('low') } : null };
  }

  private statusOnly(item: StudyListItemDto): StudyListItemDto {
    return {
      ...item,
      risk: null,
      triage: null,
      findings: [],
      warnings: [],
      warningsCount: 0,
    };
  }

  async summary(withResults = true): Promise<StudiesSummaryDto> {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [byStatus, byRisk, last24h, unreliable, reviewedHigh, reviewed24h] = await this.prisma.$transaction(
      [
        this.prisma.study.groupBy({ by: ['status'], _count: { _all: true }, orderBy: { status: 'asc' } }),
        this.prisma.study.groupBy({
          by: ['risk'],
          where: { unreliable: false, status: { not: 'reviewed' } },
          _count: { _all: true },
          orderBy: { risk: 'asc' },
        }),
        this.prisma.study.count({ where: { receivedAt: { gte: since } } }),
        this.prisma.study.count({ where: { unreliable: true } }),
        this.prisma.study.findMany({
          where: { risk: 'high', status: 'reviewed', reviewedAt: { gte: since } },
          select: { receivedAt: true, reviewedAt: true },
        }),
        this.prisma.study.count({ where: { status: 'reviewed', reviewedAt: { gte: since } } }),
      ],
    );
    const minutes = reviewedHigh.map((r) => (r.reviewedAt!.getTime() - r.receivedAt.getTime()) / 60_000);
    const st = (s: string) => {
      const row = byStatus.find((r) => r.status === s);
      return typeof row?._count === 'object' ? (row._count._all ?? 0) : 0;
    };
    const rk = (r: string) => {
      const row = byRisk.find((x) => x.risk === r);
      return typeof row?._count === 'object' ? (row._count._all ?? 0) : 0;
    };
    const all = byStatus.reduce((n, r) => n + (typeof r._count === 'object' ? (r._count._all ?? 0) : 0), 0);
    const med = median(minutes);
    return {
      main: all - unreliable,
      unreliable,
      byRisk: withResults ? { high: rk('high'), mid: rk('mid'), low: rk('low') } : null,
      pending: st('received') + st('analyzing'),
      failed: st('failed'),
      last24h,
      reviewed24h,
      medianToReviewHighMin: withResults && med !== null ? Math.round(med * 10) / 10 : null,
      medianToReviewHighCount: withResults ? minutes.length : 0,
    };
  }

  private listItem(r: StudyRow): StudyListItemDto {
    const rv = r.review;
    const lock =
      rv?.lockedById && rv.lockedUntil && rv.lockedUntil.getTime() > Date.now() && !rv.confirmedAt
        ? { login: rv.lockedBy?.login ?? '-', until: rv.lockedUntil }
        : null;
    const preds = (r.analysis?.predictions ?? []) as unknown as Prediction[];
    const critical = riskPolicy(this.config).critical;
    const rank = (p: Prediction) => (levelOf(p) === 'likely' ? 0 : critical.has(p.name_en) ? 1 : 2);
    const shown = preds
      .filter((p) => !NOT_FINDINGS.has(p.name_en) && levelOf(p) !== 'unlikely')
      .filter((p) => !coveredByCause(p, preds))
      .sort((a, b) => rank(a) - rank(b) || b.probability - a.probability);
    const findings: FindingDto[] = shown.slice(0, MAX_FINDINGS).map((p) => ({
      name_en: p.name_en,
      level: levelOf(p),
      probability: p.probability,
      critical: critical.has(p.name_en),
    }));
    return {
      id: r.id,
      number: r.number,
      numberLabel: studyLabel(r.number),
      patientCode: r.patient.code,
      receivedAt: r.receivedAt,
      studyDate: r.studyDate,
      source: r.source,
      status: r.status,
      risk: r.risk,
      triage: this.triage(r.analysis),
      findings,
      findingsMore: Math.max(0, shown.length - MAX_FINDINGS),
      warningsCount: ((r.analysis?.inputWarnings ?? []) as unknown as InputWarning[]).length,
      warnings: ((r.analysis?.inputWarnings ?? []) as unknown as InputWarning[]).map(warningReason),
      reviewed: r.status === 'reviewed',
      reviewedAt: r.reviewedAt,
      reviewedBy: r.status === 'reviewed' ? (rv?.confirmedBy?.login ?? null) : null,
      lock,
      unreliable: r.unreliable,
      hasPrevious: r.previousStudyId !== null,
      viewPosition: r.viewPosition,
      viewCode: viewInfo(r.viewPosition, r.analysis).code,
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

  private async row(id: string): Promise<StudyRow> {
    const r = await this.prisma.study.findUnique({ where: { id }, include: ROW_INCLUDE });
    if (!r) throw new NotFoundException(apiError('STUDY_NOT_FOUND', 'Study not found'));
    return r;
  }

  async detail(id: string, lang: Lang = DEFAULT_LANG): Promise<StudyDetailDto> {
    const r = await this.row(id);
    const a = r.analysis;
    const [history, exports] = await Promise.all([
      this.prisma.analysis.findMany({
        where: { studyId: r.id },
        orderBy: { createdAt: 'asc' },
        select: { id: true, createdAt: true, reason: true, viewPosition: true, modelVersion: true },
      }),
      this.prisma.pacsExport.findMany({ where: { studyId: r.id }, orderBy: { version: 'asc' } }),
    ]);
    const linked = r.previousStudyId
      ? await this.prisma.study.findUnique({ where: { id: r.previousStudyId }, include: { analysis: true } })
      : null;
    const prev = linked && comparableAsPrevious(linked) ? linked : null;
    const preds = (a?.predictions ?? []) as unknown as Prediction[];
    const info = a ? await this.inference.modelInfo().catch(() => null) : null;
    const accuracy = info?.accuracy ?? null;
    const policy = riskPolicy(this.config);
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
      review: null,
      error: analysisError(r.error),
      analysis: a
        ? {
            modelVersion: a.modelVersion,
            thresholdMethod: a.thresholdMethod,
            processingMs: a.processingMs,
            createdAt: a.createdAt,
            predictions: withLevels(preds).map((p) => ({
              ...p,
              level: levelOf(p),
              risk_level: levelForRisk(p),
              ...classQuality(p.name_en, accuracy),
              prevalence: info?.classStats?.[p.name_en]?.prevalence ?? null,
              relative: relativeRisk(p.probability, info?.classStats?.[p.name_en]?.prevalence),
              affects_risk: affectsRisk(p, policy),
              level_note: noFindingCapNote(p, preds),
              covered_by: shownCauses(p, preds),
              name_uk: undefined,
            })),
            displayMethod: a.displayMethod ?? 'risk',
            triage: this.triage(a),
            inputWarnings: warnings.map(warningReason),
            unreliable: a.unreliable,
            oodScore: a.oodScore,
            image: { width: a.imageWidth, height: a.imageHeight },
            viewPosition: a.viewPosition,
            dicom: a.dicomInfo,
          }
        : null,
      riskReason:
        a && r.status !== 'unreliable' && r.status !== 'failed'
          ? riskReason(
              a.triageDecision ? { decision: a.triageDecision as Triage['decision'] } : null,
              withLevels(preds),
              riskPolicy(this.config),
            )
          : null,
      summary: a
        ? buildSummary(
            { predictions: preds, unreliable: a.unreliable, inputWarnings: warnings, risk: r.risk },
            lang,
          )
        : null,
      summaryNote: a ? summaryNote(lang) : null,
      demoTruth: this.demoTruth.forCard(r.studyInstanceUid, a ? preds : null),
      reportEn: a
        ? {
            text: a.reportText,
            sentences: sentences(a.reportText),
            flaggedSentences: a.unreliable ? [] : contradictingSentences(a.reportText, preds),
            removedSentences: a.removedSentences as unknown[],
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
      newImagesAfterReview:
        r.newImagesAfterReview > 0 && r.newImagesAfterReviewAt
          ? { count: r.newImagesAfterReview, at: r.newImagesAfterReviewAt }
          : null,
      analysisHistory: history.map((h) => ({
        createdAt: h.createdAt,
        reason: h.reason,
        viewPosition: h.viewPosition,
        modelVersion: h.modelVersion,
        current: h.id === r.analysisId,
      })),
      pacsExports: exports.map((e) => ({
        version: e.version,
        kind: e.kind,
        createdAt: e.createdAt,
        stored: (e.orthancIds as string[]).length > 0,
        forwardedAt: e.forwardedAt,
        error: e.error,
      })),
    };
  }

  async ohifUrl(id: string, by: AuditActor, ip: string | null): Promise<{ url: string }> {
    const r = await this.row(id);
    const url = new URL(this.config.OHIF_PUBLIC_URL);
    url.searchParams.set('StudyInstanceUIDs', r.studyInstanceUid);
    await this.audit.record({
      action: 'ohif_opened',
      user: by,
      objectType: 'study',
      objectId: r.id,
      details: { number: r.number },
      ip,
    });
    return { url: url.toString() };
  }

  private async instanceOf(r: StudyRow): Promise<string> {
    if (r.analysis) return r.analysis.instanceOrthancId;
    const inst = await this.orthanc.firstXrayInstance(r.orthancId);
    if (!inst)
      throw new UnprocessableEntityException(apiError('STUDY_NO_XRAY', 'The study has no X-ray image'));
    return inst.instanceId;
  }

  async image(id: string): Promise<CachedImage & { source: 'model' | 'orthanc' }> {
    const r = await this.row(id);
    const inst = await this.instanceOf(r);
    try {
      const img = await this.cache.getOrCreate(`${inst}:render`, async () =>
        this.inference.render(await this.orthanc.instanceFile(inst)),
      );
      return { ...img, source: 'model' };
    } catch (e) {
      if (!(e instanceof InferenceError) || e.client) throw e;
      this.log.warn(`№${r.number}: модель недоступна, знімок з Orthanc (${e.message})`);
      const img = await this.cache.getOrCreate(`${inst}:orthanc`, () => this.orthanc.renderedPng(inst));
      return { ...img, source: 'orthanc' };
    }
  }

  async heatmap(id: string, classId: number): Promise<CachedImage> {
    const r = await this.row(id);
    const inst = await this.instanceOf(r);
    try {
      return await this.cache.getOrCreate(`${inst}:mask:${classId}`, async () =>
        this.inference.heatmapMask(await this.orthanc.instanceFile(inst), classId),
      );
    } catch (e) {
      if (e instanceof InferenceError && !e.client)
        throw new ServiceUnavailableException(apiError('MODEL_UNAVAILABLE', 'Model service unavailable'));
      throw e;
    }
  }
}
