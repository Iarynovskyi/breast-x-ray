import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { sortRank } from '../analysis/risk';
import { type AuditActor, AuditService } from '../audit/audit.service';
import { hasRole } from '../auth/roles';
import type { Session } from '../auth/session.store';
import { levelForDisplay as levelOf } from '../common/levels';
import type { InputWarning, Prediction } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { EventsService } from '../events/events.service';
import type { Analysis, Prisma, Review, ReviewVerdict, Study, User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ResultsQueue } from '../results/results.queue';
import { IngestService } from '../studies/ingest.service';
import { buildSummary } from '../summary/summary';
import { DEFAULT_LANG, isLang, type Lang } from '../i18n/messages';
import type { ReviewStateDto, SaveReviewDto, VerdictInputDto } from './review.dto';
import { apiError } from '../common/api-error';

export const LOCK_MS = 10 * 60_000;
export const UNCONFIRM_MS = 24 * 3_600_000;
export const REVIEW_SAVED_WINDOW_MS = 10 * 60_000;

const REVIEWABLE = new Set(['done', 'unreliable', 'failed']);

type StudyFull = Study & {
  analysis: Analysis | null;
  review:
    | (Review & {
        verdicts: ReviewVerdict[];
        confirmedBy: User | null;
        updatedBy: User | null;
        lockedBy: User | null;
      })
    | null;
};

const INCLUDE = {
  analysis: true,
  review: {
    include: {
      verdicts: { orderBy: { classId: 'asc' } },
      confirmedBy: true,
      updatedBy: true,
      lockedBy: true,
    },
  },
} as const;

export function templateConclusion(
  s: Pick<Study, 'risk'> & { analysis: Analysis | null },
  verdicts: readonly { classId: number; verdict: string }[] = [],
  lang: Lang = DEFAULT_LANG,
): string | null {
  const a = s.analysis;
  if (!a) return null;
  const rejected = new Set(verdicts.filter((v) => v.verdict === 'disagree').map((v) => v.classId));
  const preds = (a.predictions as unknown as Prediction[]).filter(
    (p) => !(rejected.has(p.id) && levelOf(p) !== 'unlikely'),
  );
  return buildSummary(
    {
      predictions: preds,
      unreliable: a.unreliable,
      inputWarnings: a.inputWarnings as unknown as InputWarning[],
      risk: s.risk,
    },
    lang,
  );
}

export function templateLangOf(
  r: { templateLang: string | null } | null | undefined,
  me?: { locale?: Lang },
): Lang {
  return isLang(r?.templateLang) ? r.templateLang : (me?.locale ?? DEFAULT_LANG);
}

export function statusBeforeReview(s: { analysis: Analysis | null }): 'done' | 'unreliable' | 'failed' {
  if (!s.analysis) return 'failed';
  return s.analysis.unreliable ? 'unreliable' : 'done';
}

@Injectable()
export class ReviewsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly results: ResultsQueue,
    private readonly ingest: IngestService,
  ) {}

  private async load(studyId: string, db: Prisma.TransactionClient = this.prisma): Promise<StudyFull> {
    const s = await db.study.findUnique({ where: { id: studyId }, include: INCLUDE });
    if (!s) throw new NotFoundException(apiError('STUDY_NOT_FOUND', 'Study not found'));
    return s;
  }

  private hhmm(d: Date): string {
    return d.toLocaleTimeString('uk-UA', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: this.config.HOSPITAL_TZ,
    });
  }

  private emit(s: Study, status = s.status): void {
    this.events.emit({ type: 'study.updated', studyId: s.id, number: s.number, status, risk: s.risk });
  }

  state(s: StudyFull, me: Session): ReviewStateDto {
    const r = s.review;
    const now = Date.now();
    const lockActive = Boolean(
      r?.lockedById && r.lockedUntil && r.lockedUntil.getTime() > now && !r.confirmedAt,
    );
    const lock = lockActive
      ? { login: r!.lockedBy?.login ?? '-', until: r!.lockedUntil!, mine: r!.lockedById === me.userId }
      : null;
    const isDoctor = hasRole(me.roles, 'doctor');
    let readOnlyReason: 'not_doctor' | 'confirmed' | 'analysis_running' | 'locked' | null = null;
    if (!isDoctor) readOnlyReason = 'not_doctor';
    else if (r?.confirmedAt) readOnlyReason = 'confirmed';
    else if (!REVIEWABLE.has(s.status)) readOnlyReason = 'analysis_running';
    else if (lock && !lock.mine) readOnlyReason = 'locked';
    const confirmedAt = r?.confirmedAt ?? null;
    const unconfirmUntil = confirmedAt ? new Date(confirmedAt.getTime() + UNCONFIRM_MS) : null;
    const canUnconfirm = Boolean(
      confirmedAt &&
      isDoctor &&
      ((r!.confirmedById === me.userId && now <= unconfirmUntil!.getTime()) || hasRole(me.roles, 'admin')),
    );
    return {
      studyId: s.id,
      verdicts: (r?.verdicts ?? []).map((v) => ({
        classId: v.classId,
        className: v.className,
        verdict: v.verdict,
        comment: v.comment,
      })),
      conclusion: r?.conclusion ?? null,
      conclusionTemplate: templateConclusion(s, r?.verdicts ?? [], templateLangOf(r, me)),
      templateLang: templateLangOf(r, me),
      pacsHeatmapClass: r?.pacsHeatmapClass ?? null,
      confirmed: confirmedAt ? { login: r!.confirmedBy?.login ?? '-', at: confirmedAt } : null,
      updated: r?.updatedAt ? { login: r.updatedBy?.login ?? '-', at: r.updatedAt } : null,
      lock,
      editable: readOnlyReason === null,
      readOnlyReason,
      canUnconfirm,
      unconfirmUntil: r?.confirmedById === me.userId ? unconfirmUntil : null,
    };
  }

  async get(studyId: string, me: Session): Promise<ReviewStateDto> {
    return this.state(await this.load(studyId), me);
  }

  async lock(studyId: string, mode: 'open' | 'renew' | 'takeover', me: Session, ip: string | null) {
    const actor: AuditActor = { id: me.userId, login: me.login };
    const before = await this.load(studyId);
    if (mode === 'open') {
      await this.audit.record({
        action: 'study_opened',
        user: actor,
        objectType: 'study',
        objectId: studyId,
        details: { number: before.number, status: before.status },
        ip,
      });
    }
    if (!REVIEWABLE.has(before.status) || before.review?.confirmedAt) return this.state(before, me);

    const now = new Date();
    const until = new Date(now.getTime() + LOCK_MS);
    let takenFrom: string | null = null;
    const changed = await this.prisma.$transaction(async (tx) => {
      await tx.review.upsert({ where: { studyId }, create: { studyId }, update: {} });
      await tx.$queryRaw`SELECT id FROM reviews WHERE study_id = ${studyId}::uuid FOR UPDATE`;
      const r = await tx.review.findUniqueOrThrow({ where: { studyId } });
      if (r.confirmedAt) return false;
      const heldByOther = Boolean(
        r.lockedById && r.lockedById !== me.userId && r.lockedUntil && r.lockedUntil > now,
      );
      if (mode === 'renew' && r.lockedById !== me.userId) return false;
      if (heldByOther && mode !== 'takeover') return false;
      if (heldByOther) takenFrom = await loginOf(tx, r.lockedById);
      await tx.review.update({
        where: { studyId },
        data: {
          lockedById: me.userId,
          lockedUntil: until,
          ...(r.templateLang ? {} : { templateLang: me.locale ?? DEFAULT_LANG }),
        },
      });
      return mode !== 'renew' || r.lockedById !== me.userId;
    });
    if (takenFrom) {
      await this.audit.record({
        action: 'study_taken_over',
        user: actor,
        objectType: 'study',
        objectId: studyId,
        details: { number: before.number, from: takenFrom },
        ip,
      });
    }
    if (changed) this.emit(before);
    return this.state(await this.load(studyId), me);
  }

  async release(studyId: string, me: Session): Promise<void> {
    const res = await this.prisma.review.updateMany({
      where: { studyId, lockedById: me.userId },
      data: { lockedById: null, lockedUntil: null },
    });
    if (res.count) {
      const s = await this.prisma.study.findUnique({ where: { id: studyId } });
      if (s) this.emit(s);
    }
  }

  private normalizeVerdicts(s: StudyFull, input: VerdictInputDto[]) {
    const preds = (s.analysis?.predictions ?? []) as unknown as Prediction[];
    const names = new Map(preds.map((p) => [p.id, p.name_en]));
    const seen = new Set<number>();
    const out: {
      classId: number;
      className: string;
      verdict: 'agree' | 'disagree';
      comment: string | null;
    }[] = [];
    for (const v of input) {
      if (seen.has(v.classId))
        throw new BadRequestException(
          apiError('REVIEW_DUPLICATE_VERDICT', `Condition ${v.classId} rated twice`, { classId: v.classId }),
        );
      seen.add(v.classId);
      if (!v.verdict) continue;
      const className = names.get(v.classId);
      if (!className)
        throw new BadRequestException(
          apiError('REVIEW_UNKNOWN_CLASS', 'Ratings are possible only for conditions from the model results'),
        );
      const comment = v.verdict === 'disagree' ? v.comment?.trim() || null : null;
      out.push({ classId: v.classId, className, verdict: v.verdict, comment });
    }
    return out;
  }

  private async writeDraft(
    tx: Prisma.TransactionClient,
    s: StudyFull,
    dto: SaveReviewDto,
    me: Session,
  ): Promise<Review> {
    if (!REVIEWABLE.has(s.status) && s.status !== 'reviewed') {
      throw new ConflictException(
        apiError(
          'REVIEW_ANALYSIS_RUNNING',
          'Analysis is still running, the review will be available after it',
        ),
      );
    }
    await tx.review.upsert({ where: { studyId: s.id }, create: { studyId: s.id }, update: {} });
    await tx.$queryRaw`SELECT id FROM reviews WHERE study_id = ${s.id}::uuid FOR UPDATE`;
    const r = await tx.review.findUniqueOrThrow({ where: { studyId: s.id } });
    const now = new Date();
    if (r.confirmedAt) {
      const login = (await loginOf(tx, r.confirmedById)) ?? '-';
      throw new ConflictException(
        apiError(
          'REVIEW_ALREADY_CONFIRMED',
          `The conclusion was already confirmed by ${login} at ${this.hhmm(r.confirmedAt)}. Editing is closed until the confirmation is revoked.`,
          { login, at: r.confirmedAt.toISOString() },
        ),
      );
    }
    if (r.lockedById && r.lockedById !== me.userId && r.lockedUntil && r.lockedUntil > now) {
      const login = (await loginOf(tx, r.lockedById)) ?? '-';
      throw new ConflictException(
        apiError('REVIEW_LOCKED', `The study is being reviewed by ${login}. Take it over to edit.`, {
          login,
        }),
      );
    }
    const data: Prisma.ReviewUpdateInput = {
      updatedBy: { connect: { id: me.userId } },
      updatedAt: now,
      lockedBy: { connect: { id: me.userId } },
      lockedUntil: new Date(now.getTime() + LOCK_MS),
    };
    if (dto.conclusion !== undefined) data.conclusion = dto.conclusion?.trim() ? dto.conclusion : null;
    if (dto.verdicts) {
      const verdicts = this.normalizeVerdicts(s, dto.verdicts);
      await tx.reviewVerdict.deleteMany({ where: { reviewId: r.id } });
      if (verdicts.length)
        await tx.reviewVerdict.createMany({ data: verdicts.map((v) => ({ ...v, reviewId: r.id })) });
    }
    return tx.review.update({ where: { id: r.id }, data });
  }

  async save(studyId: string, dto: SaveReviewDto, me: Session, ip: string | null): Promise<ReviewStateDto> {
    const s = await this.load(studyId);
    const wasMine = s.review?.lockedById === me.userId && (s.review.lockedUntil?.getTime() ?? 0) > Date.now();
    await this.prisma.$transaction((tx) => this.writeDraft(tx, s, dto, me));
    const after = await this.load(studyId);
    const key = [this.config.QUEUE_PREFIX, 'audit', 'review-saved', studyId, me.userId].join(':');
    if (await this.redis.set(key, '1', 'PX', REVIEW_SAVED_WINDOW_MS, 'NX')) {
      await this.audit.record({
        action: 'review_saved',
        user: { id: me.userId, login: me.login },
        objectType: 'study',
        objectId: studyId,
        details: { number: s.number, ...counts(after), windowMin: REVIEW_SAVED_WINDOW_MS / 60_000 },
        ip,
      });
    }
    if (!wasMine) this.emit(s);
    return this.state(after, me);
  }

  async confirm(
    studyId: string,
    dto: SaveReviewDto,
    me: Session,
    ip: string | null,
  ): Promise<ReviewStateDto> {
    const s = await this.load(studyId);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const r = await this.writeDraft(tx, s, dto, me);
      const verdicts = await tx.reviewVerdict.findMany({ where: { reviewId: r.id } });
      const conclusion = r.conclusion ?? templateConclusion(s, verdicts, templateLangOf(r, me));
      if (!conclusion?.trim()) {
        throw new BadRequestException(
          apiError('REVIEW_EMPTY_CONCLUSION', 'The conclusion must not be empty'),
        );
      }
      await tx.review.update({
        where: { id: r.id },
        data: {
          conclusion,
          confirmedById: me.userId,
          confirmedAt: now,
          lockedById: null,
          lockedUntil: null,
          ...(dto.pacsHeatmapClass !== undefined ? { pacsHeatmapClass: dto.pacsHeatmapClass } : {}),
        },
      });
      await tx.study.update({
        where: { id: studyId },
        data: { status: 'reviewed', reviewedAt: now, sortRank: sortRank('reviewed', s.risk) },
      });
    });
    const after = await this.load(studyId);
    await this.audit.record({
      action: 'review_confirmed',
      user: { id: me.userId, login: me.login },
      objectType: 'study',
      objectId: studyId,
      details: {
        number: s.number,
        risk: s.risk,
        ...counts(after),
        conclusionEdited:
          after.review?.conclusion !==
          templateConclusion(after, after.review?.verdicts ?? [], templateLangOf(after.review, me)),
        minutesSinceReceived: Math.round((now.getTime() - s.receivedAt.getTime()) / 60_000),
      },
      ip,
    });
    this.emit(after, 'reviewed');
    if (this.config.RESULTS_TO_PACS === 'confirmed') await this.results.enqueue(studyId, 'confirmed');
    return this.state(after, me);
  }

  async unconfirm(studyId: string, reason: string, me: Session, ip: string | null): Promise<ReviewStateDto> {
    const s = await this.load(studyId);
    const r = s.review;
    if (!r?.confirmedAt) {
      throw new ConflictException(apiError('REVIEW_NOT_CONFIRMED', 'The conclusion is not confirmed yet'));
    }
    const own = r.confirmedById === me.userId;
    const inTime = Date.now() - r.confirmedAt.getTime() <= UNCONFIRM_MS;
    if (!hasRole(me.roles, 'admin') && !(own && inTime)) {
      throw new ForbiddenException(
        own
          ? apiError(
              'REVIEW_UNCONFIRM_EXPIRED',
              'More than 24 h have passed since confirmation, only an administrator with the physician role can revoke it',
            )
          : apiError(
              'REVIEW_UNCONFIRM_NOT_OWNER',
              `Only the confirming physician (${r.confirmedBy?.login ?? '-'}) within 24 h, or an administrator with the physician role, can revoke the confirmation`,
              { login: r.confirmedBy?.login ?? '-' },
            ),
      );
    }
    const status = statusBeforeReview(s);
    const res = await this.prisma.$transaction(async (tx) => {
      const upd = await tx.review.updateMany({
        where: { id: r.id, confirmedAt: r.confirmedAt },
        data: {
          confirmedById: null,
          confirmedAt: null,
          lockedById: me.userId,
          lockedUntil: new Date(Date.now() + LOCK_MS),
        },
      });
      if (upd.count !== 1) return 0;
      await tx.study.update({
        where: { id: studyId },
        data: { status, reviewedAt: null, sortRank: sortRank(status, s.risk) },
      });
      return 1;
    });
    if (!res)
      throw new ConflictException(
        apiError('REVIEW_CHANGED', 'The confirmation has already changed, reload the page'),
      );
    await this.audit.record({
      action: 'review_unconfirmed',
      user: { id: me.userId, login: me.login },
      objectType: 'study',
      objectId: studyId,
      details: {
        number: s.number,
        reason: reason.trim(),
        confirmedBy: r.confirmedBy?.login ?? null,
        confirmedAt: r.confirmedAt.toISOString(),
      },
      ip,
    });
    await this.ingest.reconsiderAfterUnconfirm(studyId);
    const after = await this.load(studyId);
    this.emit(after, after.status);
    if (this.config.RESULTS_TO_PACS === 'confirmed') {
      const sent = await this.prisma.pacsExport.count({ where: { studyId, kind: 'confirmed' } });
      if (sent) {
        await this.results.enqueue(studyId, 'revoked', {
          by: me.login,
          at: new Date().toISOString(),
          reason: reason.trim(),
        });
      }
    }
    return this.state(after, me);
  }
}

async function loginOf(tx: Prisma.TransactionClient, id: string | null): Promise<string | null> {
  if (!id) return null;
  return (await tx.user.findUnique({ where: { id }, select: { login: true } }))?.login ?? null;
}

function counts(s: StudyFull): { agree: number; disagree: number } {
  const v = s.review?.verdicts ?? [];
  return {
    agree: v.filter((x) => x.verdict === 'agree').length,
    disagree: v.filter((x) => x.verdict === 'disagree').length,
  };
}
