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
import { levelOf } from '../common/levels';
import type { InputWarning, Prediction } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { EventsService } from '../events/events.service';
import type { Analysis, Prisma, Review, ReviewVerdict, Study, User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ResultsQueue } from '../results/results.queue';
import { IngestService } from '../studies/ingest.service';
import { buildSummaryUk } from '../summary/summary';
import type { ReviewStateDto, SaveReviewDto, VerdictInputDto } from './review.dto';

/** «В роботі»: м'яке блокування на 10 хв; картка продовжує його, поки відкрита. */
export const LOCK_MS = 10 * 60_000;
/** Автор може скасувати своє підтвердження протягом 24 год (далі — лише адміністратор з роллю лікаря). */
export const UNCONFIRM_MS = 24 * 3_600_000;
/** review_saved пишеться в журнал не на кожне автозбереження, а раз на 10 хв для пари лікар + дослідження. */
export const REVIEW_SAVED_WINDOW_MS = 10 * 60_000;

/** Статуси, у яких дослідження можна рецензувати (failed — перегляд без моделі). */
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

/**
 * Шаблонний висновок українською (чернетка висновку лікаря, поки він не редагував текст). Стани, з якими лікар не
 * погодився («Не згоден» на «можливо» / «ймовірно»), у чернетку не потрапляють.
 */
export function templateConclusion(
  s: Pick<Study, 'risk'> & { analysis: Analysis | null },
  verdicts: readonly { classId: number; verdict: string }[] = [],
): string | null {
  const a = s.analysis;
  if (!a) return null;
  const rejected = new Set(verdicts.filter((v) => v.verdict === 'disagree').map((v) => v.classId));
  const preds = (a.predictions as unknown as Prediction[]).filter(
    (p) => !(rejected.has(p.id) && levelOf(p) !== 'unlikely'),
  );
  return buildSummaryUk({
    predictions: preds,
    unreliable: a.unreliable,
    inputWarnings: a.inputWarnings as unknown as InputWarning[],
    risk: s.risk,
  });
}

/** Статус після скасування підтвердження: той, що був до рецензії. */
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
    if (!s) throw new NotFoundException('Дослідження не знайдено');
    return s;
  }

  /** Час для повідомлень — у поясі лікарні. */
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

  // ------------------------------------------------------------------ стан для картки
  state(s: StudyFull, me: Session): ReviewStateDto {
    const r = s.review;
    const now = Date.now();
    const lockActive = Boolean(
      r?.lockedById && r.lockedUntil && r.lockedUntil.getTime() > now && !r.confirmedAt,
    );
    const lock = lockActive
      ? { login: r!.lockedBy?.login ?? '—', until: r!.lockedUntil!, mine: r!.lockedById === me.userId }
      : null;
    const isDoctor = hasRole(me.roles, 'doctor');
    let readOnlyReason: string | null = null;
    if (!isDoctor) readOnlyReason = 'Рецензію веде лише лікар';
    else if (r?.confirmedAt) readOnlyReason = 'Висновок підтверджено — редагування закрите';
    else if (!REVIEWABLE.has(s.status)) readOnlyReason = 'Аналіз ще триває';
    else if (lock && !lock.mine) readOnlyReason = `Дослідження в роботі в лікаря ${lock.login}`;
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
      conclusionTemplate: templateConclusion(s, r?.verdicts ?? []),
      pacsHeatmapClass: r?.pacsHeatmapClass ?? null,
      confirmed: confirmedAt ? { login: r!.confirmedBy?.login ?? '—', at: confirmedAt } : null,
      updated: r?.updatedAt ? { login: r.updatedBy?.login ?? '—', at: r.updatedAt } : null,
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

  // ------------------------------------------------------------------ «В роботі»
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
      // без include: вкладені запити в транзакції Prisma виконує паралельно на одному з'єднанні
      const r = await tx.review.findUniqueOrThrow({ where: { studyId } });
      if (r.confirmedAt) return false;
      const heldByOther = Boolean(
        r.lockedById && r.lockedById !== me.userId && r.lockedUntil && r.lockedUntil > now,
      );
      if (mode === 'renew' && r.lockedById !== me.userId) return false; // блокування вже взяв інший — не відбираємо
      if (heldByOther && mode !== 'takeover') return false;
      if (heldByOther) takenFrom = await loginOf(tx, r.lockedById);
      await tx.review.update({ where: { studyId }, data: { lockedById: me.userId, lockedUntil: until } });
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

  /** Лікар закрив картку: звільнити своє блокування. */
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

  // ------------------------------------------------------------------ збереження і підтвердження
  /** Перевірки й нормалізація оцінок: стан має бути в аналізі, коментар — лише до «не згоден». */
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
      if (seen.has(v.classId)) throw new BadRequestException(`Стан ${v.classId} оцінено двічі`);
      seen.add(v.classId);
      if (!v.verdict) continue;
      const className = names.get(v.classId);
      if (!className) throw new BadRequestException('Оцінки можливі лише для станів з результатів моделі');
      const comment = v.verdict === 'disagree' ? v.comment?.trim() || null : null;
      out.push({ classId: v.classId, className, verdict: v.verdict, comment });
    }
    return out;
  }

  /**
   * Спільна частина збереження й підтвердження: у транзакції з блокуванням рядка рецензії перевіряє, що дослідження
   * можна редагувати цьому лікарю, зберігає оцінки й висновок і бере «В роботі».
   */
  private async writeDraft(
    tx: Prisma.TransactionClient,
    s: StudyFull,
    dto: SaveReviewDto,
    me: Session,
  ): Promise<Review> {
    if (!REVIEWABLE.has(s.status) && s.status !== 'reviewed') {
      throw new ConflictException('Аналіз ще триває — рецензія буде доступна після нього');
    }
    await tx.review.upsert({ where: { studyId: s.id }, create: { studyId: s.id }, update: {} });
    await tx.$queryRaw`SELECT id FROM reviews WHERE study_id = ${s.id}::uuid FOR UPDATE`;
    const r = await tx.review.findUniqueOrThrow({ where: { studyId: s.id } });
    const now = new Date();
    if (r.confirmedAt) {
      throw new ConflictException(
        `Висновок уже підтвердив ${(await loginOf(tx, r.confirmedById)) ?? 'інший лікар'} о ${this.hhmm(r.confirmedAt)}. ` +
          'Редагування закрите; змінити можна лише після скасування підтвердження.',
      );
    }
    if (r.lockedById && r.lockedById !== me.userId && r.lockedUntil && r.lockedUntil > now) {
      throw new ConflictException(
        `Дослідження в роботі в лікаря ${(await loginOf(tx, r.lockedById)) ?? '—'}. Візьміть його на себе, щоб редагувати.`,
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
    // журнал — агреговано: перше збереження в 10-хвилинному вікні для пари «лікар + дослідження»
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
      const conclusion = r.conclusion ?? templateConclusion(s, verdicts);
      if (!conclusion?.trim()) throw new BadRequestException('Висновок не може бути порожнім');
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
          after.review?.conclusion !== templateConclusion(after, after.review?.verdicts ?? []),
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
    if (!r?.confirmedAt) throw new ConflictException('Висновок ще не підтверджено');
    const own = r.confirmedById === me.userId;
    const inTime = Date.now() - r.confirmedAt.getTime() <= UNCONFIRM_MS;
    if (!hasRole(me.roles, 'admin') && !(own && inTime)) {
      throw new ForbiddenException(
        own
          ? 'Минуло понад 24 год після підтвердження — скасувати може лише адміністратор з роллю лікаря'
          : `Скасувати підтвердження може лише лікар, який підтвердив (${r.confirmedBy?.login ?? '—'}), протягом 24 год, або адміністратор з роллю лікаря`,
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
    if (!res) throw new ConflictException('Підтвердження вже змінилося — оновіть сторінку');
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
    // після підтвердження надійшли нові знімки: тепер лікар вирішив переглянути — краща проєкція йде на повторний аналіз
    await this.ingest.reconsiderAfterUnconfirm(studyId);
    const after = await this.load(studyId);
    this.emit(after, after.status);
    // у PACS уже є підтверджений висновок — нова версія SR з позначкою «скасовано» (стару не видаляємо)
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
