import { BadRequestException, Injectable } from '@nestjs/common';

import { type AuditActor, AuditService } from '../audit/audit.service';
import type { Prisma } from '../generated/prisma/client';
import { DEFAULT_DISPLAY_METHOD, DISPLAY_METHODS, type DisplayMethod } from '../common/levels';
import { PrismaService } from '../prisma/prisma.service';

export const THRESHOLD_METHODS = ['f1', 'youden', 'spec90'] as const;
export const TRIAGE_TARGETS = ['0.95', '0.98'] as const;
export type ThresholdMethod = (typeof THRESHOLD_METHODS)[number];
export type TriageTarget = (typeof TRIAGE_TARGETS)[number];

export interface AnalysisSettings {
  thresholdMethod: ThresholdMethod | null;
  triageTarget: TriageTarget | null;
  displayMethod: DisplayMethod;
  updatedAt: Date | null;
  updatedBy: string | null;
}

const KEYS = {
  thresholdMethod: 'threshold_method',
  triageTarget: 'triage_target',
  displayMethod: 'display_method',
} as const;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<AnalysisSettings> {
    const rows = await this.prisma.appSetting.findMany({ where: { key: { in: Object.values(KEYS) } } });
    const by = new Map(rows.map((r) => [r.key, r]));
    const last = rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    const login = last?.updatedById
      ? ((await this.prisma.user.findUnique({ where: { id: last.updatedById }, select: { login: true } }))
          ?.login ?? null)
      : null;
    const val = <T extends string>(k: string, allowed: readonly T[]): T | null => {
      const v = by.get(k)?.value;
      return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : null;
    };
    return {
      thresholdMethod: val(KEYS.thresholdMethod, THRESHOLD_METHODS),
      triageTarget: val(KEYS.triageTarget, TRIAGE_TARGETS),
      displayMethod: val(KEYS.displayMethod, DISPLAY_METHODS) ?? DEFAULT_DISPLAY_METHOD,
      updatedAt: last?.updatedAt ?? null,
      updatedBy: login,
    };
  }

  async displayMethod(): Promise<DisplayMethod> {
    return (await this.get()).displayMethod;
  }

  async analysisOptions(): Promise<{ threshold_method?: string; triage_target?: string }> {
    const s = await this.get();
    return {
      ...(s.thresholdMethod ? { threshold_method: s.thresholdMethod } : {}),
      ...(s.triageTarget ? { triage_target: s.triageTarget } : {}),
    };
  }

  async set(
    by: AuditActor,
    dto: { thresholdMethod?: string; triageTarget?: string; displayMethod?: string },
    effectiveBefore: { thresholdMethod: string; triageTarget: string },
    ip: string | null,
  ): Promise<AnalysisSettings> {
    const changes: { key: string; from: string; to: string }[] = [];
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    if (dto.thresholdMethod !== undefined) {
      if (!(THRESHOLD_METHODS as readonly string[]).includes(dto.thresholdMethod)) {
        throw new BadRequestException({
          code: 'SETTINGS_INVALID_THRESHOLD_METHOD',
          message: `Threshold method: ${THRESHOLD_METHODS.join(' / ')}`,
        });
      }
      if (dto.thresholdMethod !== effectiveBefore.thresholdMethod) {
        changes.push({
          key: KEYS.thresholdMethod,
          from: effectiveBefore.thresholdMethod,
          to: dto.thresholdMethod,
        });
      }
      ops.push(this.upsert(KEYS.thresholdMethod, dto.thresholdMethod, by.id));
    }
    if (dto.triageTarget !== undefined) {
      if (!(TRIAGE_TARGETS as readonly string[]).includes(dto.triageTarget)) {
        throw new BadRequestException({
          code: 'SETTINGS_INVALID_TRIAGE_TARGET',
          message: `Triage target: ${TRIAGE_TARGETS.join(' / ')}`,
        });
      }
      if (dto.triageTarget !== effectiveBefore.triageTarget) {
        changes.push({ key: KEYS.triageTarget, from: effectiveBefore.triageTarget, to: dto.triageTarget });
      }
      ops.push(this.upsert(KEYS.triageTarget, dto.triageTarget, by.id));
    }
    if (dto.displayMethod !== undefined) {
      if (!(DISPLAY_METHODS as readonly string[]).includes(dto.displayMethod)) {
        throw new BadRequestException({
          code: 'SETTINGS_INVALID_DISPLAY_METHOD',
          message: `Display threshold: ${DISPLAY_METHODS.join(' / ')}`,
        });
      }
      const before = (await this.get()).displayMethod;
      if (dto.displayMethod !== before) {
        changes.push({ key: KEYS.displayMethod, from: before, to: dto.displayMethod });
      }
      ops.push(this.upsert(KEYS.displayMethod, dto.displayMethod, by.id));
    }
    if (!ops.length) throw new BadRequestException({ code: 'SETTINGS_NO_CHANGES', message: 'No changes' });
    await this.prisma.$transaction(ops);
    if (changes.length) {
      await this.audit.record({
        action: 'settings_changed',
        user: by,
        objectType: 'settings',
        objectId: 'analysis',
        details: { changes, appliesTo: 'new_analyses' },
        ip,
      });
    }
    return this.get();
  }

  private upsert(key: string, value: string, userId: string) {
    return this.prisma.appSetting.upsert({
      where: { key },
      create: { key, value, updatedById: userId },
      update: { value, updatedById: userId },
    });
  }
}
