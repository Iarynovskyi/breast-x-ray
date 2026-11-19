import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

import { RISK_LABEL_UK, riskPolicy, riskReason } from '../analysis/risk';
import { type AuditActor, AuditService } from '../audit/audit.service';
import { studyLabel } from '../common/format';
import type { InputWarning, Prediction, Triage } from '../common/types';
import { levelOf, withLevels } from '../common/levels';
import { classQuality, LOW_ACCURACY_HINT_UK } from '../common/model-quality';
import { DemoTruthService } from '../demo/demo-truth.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { compareAnalyses } from '../dynamics/dynamics';
import { comparableAsPrevious } from '../dynamics/previous';
import { NO_FINDING_CAP_RULE_UK, noFindingCapNote } from '../common/levels';
import { viewInfo } from '../common/view';
import { contradictingSentences, sentences } from '../report/contradictions';
import type { Analysis, Patient, Prisma, Review, Study, User } from '../generated/prisma/client';
import { InferenceClient } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import { buildSummaryUk, SUMMARY_NOTE_UK } from '../summary/summary';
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

/** Статуси як у макеті Main.dc.html; «В роботі · логін» — поверх статусу, поки лікар має картку відкритою. */
export const STATUS_LABEL_UK: Record<string, string> = {
  received: 'В обробці',
  analyzing: 'В обробці',
  done: 'Новий',
  unreliable: 'Потрібен повторний знімок',
  failed: 'Помилка аналізу',
  reviewed: 'Переглянуто',
};
const EXPORT_KIND_UK: Record<string, string> = {
  ai: 'Результат ШІ',
  confirmed: 'Підтверджено лікарем',
  revoked: 'Підтвердження скасовано',
};
const SOURCE_LABEL_UK: Record<string, string> = { dicom: 'Апарат', manual: 'Вручну' };
const NOT_FINDINGS = new Set(['No Finding', 'Support Devices']);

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

/** Медіана хвилин від надходження до підтвердження (першочергові, підтверджені за 24 год). */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

@Injectable()
export class StudiesService {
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

  // ------------------------------------------------------------------ робочий список
  /** withResults=false — для ролей без «лікаря»: лише статуси, без ризику, знахідок і попереджень моделі. */
  async list(q: StudiesQueryDto, withResults = true): Promise<StudyListDto> {
    const where: Prisma.StudyWhereInput = { unreliable: q.queue === 'unreliable' };
    if (q.hideReviewed) where.status = { not: 'reviewed' };
    if (q.risk && withResults) where.risk = q.risk;
    if (q.search) {
      // номер дослідження або код пацієнта, з частковими збігами (studies/search.ts)
      const s = searchWhere(q.search);
      if (!s) {
        const zero = { main: 0, unreliable: 0, byRisk: withResults ? { high: 0, mid: 0, low: 0 } : null };
        return { items: [], total: 0, page: q.page, pageSize: q.pageSize, counts: zero };
      }
      where.AND = [s];
    }
    // не в транзакції: вкладені include Prisma в транзакції запускає паралельно на одному з'єднанні (pg це забороняє)
    const [total, rows] = await Promise.all([
      this.prisma.study.count({ where }),
      this.prisma.study.findMany({
        where,
        include: ROW_INCLUDE,
        // порядок за ризиком — теж результат моделі: без ролі лікаря — лише за часом. Усередині групи ризику — за
        // балом (1 − P(без патологій), спадання; без балу — в кінці групи), далі новіші вище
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

  /**
   * Лічильники вкладок і фільтрів ризику з урахуванням пошуку (ручне тестування): ті самі правила, що й у summary —
   * черги рахують усі дослідження, ризик — лише непереглянуті в основній черзі.
   */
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
      // лаборант не бачить ризику: «Новий» (= «чекає лікаря») для нього — «Проаналізовано»
      statusLabel: item.status === 'done' && !item.lock ? 'Проаналізовано' : item.statusLabel,
      risk: null,
      riskLabel: null,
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
        // лічильники ризику — лише непереглянуті в основній черзі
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
        ? { login: rv.lockedBy?.login ?? '—', until: rv.lockedUntil }
        : null;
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
      statusLabel: lock ? `В роботі · ${lock.login}` : (STATUS_LABEL_UK[r.status] ?? r.status),
      risk: r.risk,
      riskLabel: r.risk ? RISK_LABEL_UK[r.risk] : null,
      triage: this.triage(r.analysis),
      findings,
      warningsCount: ((r.analysis?.inputWarnings ?? []) as unknown as InputWarning[]).length,
      warnings: (r.analysis?.inputWarnings ?? []) as unknown as InputWarning[],
      reviewed: r.status === 'reviewed',
      reviewedAt: r.reviewedAt,
      reviewedBy: r.status === 'reviewed' ? (rv?.confirmedBy?.login ?? null) : null,
      lock,
      unreliable: r.unreliable,
      hasPrevious: r.previousStudyId !== null,
      viewPosition: r.viewPosition,
      viewLabel: viewInfo(r.viewPosition, r.analysis).label,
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
    const r = await this.prisma.study.findUnique({ where: { id }, include: ROW_INCLUDE });
    if (!r) throw new NotFoundException('Дослідження не знайдено');
    return r;
  }

  async detail(id: string): Promise<StudyDetailDto> {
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
    // зв'язок перераховується за правилом dynamics/previous.ts; перевірка тут — на випадок зв'язку, що ще не
    // перераховано (напр., аналіз попереднього саме повторюється)
    const linked = r.previousStudyId
      ? await this.prisma.study.findUnique({ where: { id: r.previousStudyId }, include: { analysis: true } })
      : null;
    const prev = linked && comparableAsPrevious(linked) ? linked : null;
    const preds = (a?.predictions ?? []) as unknown as Prediction[];
    // AUROC станів — з картки поточної моделі; сервіс моделі недоступний — без позначки
    const testAuroc = a ? ((await this.inference.modelInfo().catch(() => null))?.testAuroc ?? null) : null;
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
      error: r.error,
      analysis: a
        ? {
            modelVersion: a.modelVersion,
            thresholdMethod: a.thresholdMethod,
            processingMs: a.processingMs,
            createdAt: a.createdAt,
            predictions: withLevels(preds).map((p) => ({
              ...p,
              ...classQuality(p.name_en, testAuroc),
              // «Без патологій · можливо · 60 %»: чому не «ймовірно» (common/levels.ts)
              level_note: noFindingCapNote(p, preds),
            })),
            noFindingRule: NO_FINDING_CAP_RULE_UK,
            lowAccuracyHint: LOW_ACCURACY_HINT_UK,
            triage: this.triage(a),
            inputWarnings: warnings,
            unreliable: a.unreliable,
            oodScore: a.oodScore,
            image: { width: a.imageWidth, height: a.imageHeight },
            viewPosition: a.viewPosition,
            dicom: a.dicomInfo,
          }
        : null,
      // пояснення ризику — той самий розбір, що й riskOf (analysis/risk.ts)
      riskReason:
        a && r.status !== 'unreliable' && r.status !== 'failed'
          ? riskReason(
              a.triageDecision ? { decision: a.triageDecision as Triage['decision'] } : null,
              withLevels(preds),
              riskPolicy(this.config),
            )
          : null,
      summaryUk: a
        ? buildSummaryUk({
            predictions: preds,
            unreliable: a.unreliable,
            inputWarnings: warnings,
            risk: r.risk,
          })
        : null,
      summaryNote: a ? SUMMARY_NOTE_UK : null,
      demoTruth: this.demoTruth.forCard(r.studyInstanceUid, a ? preds : null),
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
        kindLabel: EXPORT_KIND_UK[e.kind] ?? e.kind,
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
