import { BadRequestException, Inject, Injectable } from '@nestjs/common';

import { type AuditActor, AuditService } from '../audit/audit.service';
import { studyLabel, tzOffsetMinutes, zonedWallTimeToUtc } from '../common/format';
import type { Prediction } from '../common/types';
import { levelForDisplay as levelOf } from '../common/levels';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { median } from '../studies/studies.service';
import { PrismaService } from '../prisma/prisma.service';
import { apiError } from '../common/api-error';
import { className, DEFAULT_LANG, type Lang, t } from '../i18n/messages';

const NO_FINDING = 'No Finding';
const NOT_PATHOLOGY = new Set([NO_FINDING, 'Support Devices']);
export const LOW_AGREEMENT = 0.85;
const DAY = 86_400_000;

export interface Period {
  from: string;
  to: string;
}

export interface StatsDto {
  period: Period & { days: number; timeZone: string };
  studies: { total: number; dicom: number; manual: number };
  medianToReview: { allMin: number | null; allCount: number; highMin: number | null; highCount: number };
  deferrable: {
    analyzed: number;
    deferrable: number;
    share: number | null;
    reviewed: number;
    pathological: number;
    pathologicalStudies: string[];
  };
  agreement: { agree: number; total: number; share: number | null };
  byDay: { date: string; high: number; mid: number; low: number; other: number }[];
  byClass: { className: string; agree: number; total: number; share: number; low: boolean }[];
  settings: { thresholdMethod: string; triageTarget: number | null; studies: number }[];
}

const pad = (n: number) => String(n).padStart(2, '0');

@Injectable()
export class StatsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  localDate(d: Date): string {
    const w = new Date(d.getTime() + tzOffsetMinutes(this.config.HOSPITAL_TZ, d.getTime()) * 60_000);
    return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
  }

  range(p: Period): { start: Date; end: Date; days: string[] } {
    const parse = (s: string) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (!m) throw new BadRequestException(apiError('STATS_BAD_DATE', 'Period dates: YYYY-MM-DD'));
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    };
    const a = parse(p.from);
    const b = parse(p.to);
    if (b < a) throw new BadRequestException(apiError('STATS_BAD_RANGE', 'The period starts after it ends'));
    if (b - a > 366 * DAY) {
      throw new BadRequestException(apiError('STATS_RANGE_TOO_LONG', 'The period must not exceed a year'));
    }
    const days: string[] = [];
    for (let t = a; t <= b; t += DAY) {
      const d = new Date(t);
      days.push(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`);
    }
    return {
      start: zonedWallTimeToUtc(a, this.config.HOSPITAL_TZ),
      end: zonedWallTimeToUtc(b + DAY, this.config.HOSPITAL_TZ),
      days,
    };
  }

  private async load(p: Period) {
    const { start, end, days } = this.range(p);
    const studies = await this.prisma.study.findMany({
      where: { receivedAt: { gte: start, lt: end } },
      include: { analysis: true, review: { include: { verdicts: true } } },
      orderBy: { number: 'asc' },
    });
    return { studies, days };
  }

  async stats(p: Period): Promise<StatsDto> {
    const { studies, days } = await this.load(p);
    const byDay = new Map(days.map((d) => [d, { date: d, high: 0, mid: 0, low: 0, other: 0 }]));
    const toReview: number[] = [];
    const toReviewHigh: number[] = [];
    let analyzed = 0;
    let deferrable = 0;
    let deferrableReviewed = 0;
    const pathological: string[] = [];
    let agree = 0;
    let total = 0;
    const cls = new Map<string, { className: string; agree: number; total: number }>();
    const settings = new Map<
      string,
      { thresholdMethod: string; triageTarget: number | null; studies: number }
    >();

    for (const s of studies) {
      const day = byDay.get(this.localDate(s.receivedAt));
      if (day) {
        if (s.risk && !s.unreliable) day[s.risk]++;
        else day.other++;
      }
      if (s.reviewedAt) {
        const min = (s.reviewedAt.getTime() - s.receivedAt.getTime()) / 60_000;
        toReview.push(min);
        if (s.risk === 'high') toReviewHigh.push(min);
      }
      const a = s.analysis;
      const preds = (a?.predictions ?? []) as unknown as Prediction[];
      const byName = new Map(preds.map((x) => [x.name_en, x]));
      const verdicts = s.review?.verdicts ?? [];
      if (a) {
        const key = `${a.thresholdMethod}|${a.triageTarget ?? ''}`;
        const cur = settings.get(key) ?? {
          thresholdMethod: a.thresholdMethod,
          triageTarget: a.triageTarget,
          studies: 0,
        };
        cur.studies++;
        settings.set(key, cur);
      }
      if (a && a.triageDecision) {
        analyzed++;
        if (a.triageDecision === 'deferrable') {
          deferrable++;
          if (verdicts.length || s.review?.confirmedAt) deferrableReviewed++;
          const found = verdicts.some((v) => {
            if (v.className === NO_FINDING) return v.verdict === 'disagree';
            if (NOT_PATHOLOGY.has(v.className) || v.verdict !== 'agree') return false;
            const pr = byName.get(v.className);
            const level = pr ? levelOf(pr) : null;
            return level === 'likely' || level === 'possible';
          });
          if (found) pathological.push(studyLabel(s.number));
        }
      }
      for (const v of verdicts) {
        total++;
        if (v.verdict === 'agree') agree++;
        const c = cls.get(v.className) ?? {
          className: v.className,
          agree: 0,
          total: 0,
        };
        c.total++;
        if (v.verdict === 'agree') c.agree++;
        cls.set(v.className, c);
      }
    }
    const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
    return {
      period: { ...p, days: days.length, timeZone: this.config.HOSPITAL_TZ },
      studies: {
        total: studies.length,
        dicom: studies.filter((s) => s.source === 'dicom').length,
        manual: studies.filter((s) => s.source === 'manual').length,
      },
      medianToReview: {
        allMin: r1(median(toReview)),
        allCount: toReview.length,
        highMin: r1(median(toReviewHigh)),
        highCount: toReviewHigh.length,
      },
      deferrable: {
        analyzed,
        deferrable,
        share: analyzed ? deferrable / analyzed : null,
        reviewed: deferrableReviewed,
        pathological: pathological.length,
        pathologicalStudies: pathological,
      },
      agreement: { agree, total, share: total ? agree / total : null },
      byDay: [...byDay.values()],
      byClass: [...cls.values()]
        .map((c) => ({ ...c, share: c.agree / c.total, low: c.agree / c.total < LOW_AGREEMENT }))
        .sort((x, y) => y.share - x.share || y.total - x.total),
      settings: [...settings.values()].sort((x, y) => y.studies - x.studies),
    };
  }

  async verdictsCsv(
    p: Period,
    by: AuditActor,
    ip: string | null,
    lang: Lang = DEFAULT_LANG,
  ): Promise<{ csv: string; rows: number }> {
    const { studies } = await this.load(p);
    const head = [
      'study_number',
      'class',
      'model_level',
      'probability',
      'threshold',
      'doctor_verdict',
      'has_comment',
      'view_position',
      'source',
      'model_version',
      'threshold_method',
      'triage_target',
      'risk',
      'received_at',
      'confirmed',
      'text',
    ];
    const lines = [head.join(',')];
    let rows = 0;
    for (const s of studies) {
      const preds = (s.analysis?.predictions ?? []) as unknown as Prediction[];
      const byName = new Map(preds.map((x) => [x.name_en, x]));
      for (const v of s.review?.verdicts ?? []) {
        const pr = byName.get(v.className);
        lines.push(
          [
            String(s.number),
            v.className,
            pr ? levelOf(pr) : '',
            pr ? pr.probability.toFixed(4) : '',
            pr ? pr.threshold.toFixed(4) : '',
            v.verdict,
            v.comment ? '1' : '0',
            s.analysis?.viewPosition ?? s.viewPosition ?? '',
            s.source,
            s.analysis?.modelVersion ?? '',
            s.analysis?.thresholdMethod ?? '',
            s.analysis?.triageTarget?.toString() ?? '',
            s.risk ?? '',
            this.localDate(s.receivedAt),
            s.review?.confirmedAt ? '1' : '0',
            `${className(lang, v.className)}: ${pr ? t(lang, `level.${levelOf(pr)}`) : '-'} → ${t(lang, `verdict.${v.verdict}` as 'verdict.agree')}`,
          ]
            .map(csvCell)
            .join(','),
        );
        rows++;
      }
    }
    await this.audit.record({
      action: 'stats_exported',
      user: by,
      details: { from: p.from, to: p.to, rows, kind: 'verdicts_csv', lang },
      ip,
    });
    return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, rows };
  }
}

export function csvCell(v: string): string {
  let s = v;
  // Захист від виконання формул в Excel
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
