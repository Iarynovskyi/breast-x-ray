import { BadRequestException, Injectable } from '@nestjs/common';

import { type AuditActor, AuditService } from '../audit/audit.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const THRESHOLD_METHODS = ['f1', 'youden', 'spec90'] as const;
export const TRIAGE_TARGETS = ['0.95', '0.98'] as const;
export type ThresholdMethod = (typeof THRESHOLD_METHODS)[number];
export type TriageTarget = (typeof TRIAGE_TARGETS)[number];

export interface AnalysisSettings {
  /** null — не задано адміністратором: діє значення сервісу моделі (THRESHOLD_METHOD / TRIAGE_TARGET у .env). */
  thresholdMethod: ThresholdMethod | null;
  triageTarget: TriageTarget | null;
  updatedAt: Date | null;
  updatedBy: string | null;
}

const KEYS = { thresholdMethod: 'threshold_method', triageTarget: 'triage_target' } as const;

/**
 * Налаштування, які адміністратор змінює без перезапуску (таблиця app_settings): набір порогів «виявлено» і ціль
 * сортування. Діють на нові аналізи (воркер передає їх у сервіс моделі в кожному запиті); старі аналізи не
 * перераховуються — з якими налаштуваннями їх оцінено, видно в analyses.threshold_method / triage_target.
 */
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
      updatedAt: last?.updatedAt ?? null,
      updatedBy: login,
    };
  }

  /** Поля запиту до сервісу моделі (лише задані адміністратором). */
  async analysisOptions(): Promise<{ threshold_method?: string; triage_target?: string }> {
    const s = await this.get();
    return {
      ...(s.thresholdMethod ? { threshold_method: s.thresholdMethod } : {}),
      ...(s.triageTarget ? { triage_target: s.triageTarget } : {}),
    };
  }

  async set(
    by: AuditActor,
    dto: { thresholdMethod?: string; triageTarget?: string },
    effectiveBefore: { thresholdMethod: string; triageTarget: string },
    ip: string | null,
  ): Promise<AnalysisSettings> {
    const changes: { key: string; from: string; to: string }[] = [];
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    if (dto.thresholdMethod !== undefined) {
      if (!(THRESHOLD_METHODS as readonly string[]).includes(dto.thresholdMethod)) {
        throw new BadRequestException(`Режим порогу: ${THRESHOLD_METHODS.join(' / ')}`);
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
        throw new BadRequestException(`Ціль сортування: ${TRIAGE_TARGETS.join(' / ')}`);
      }
      if (dto.triageTarget !== effectiveBefore.triageTarget) {
        changes.push({ key: KEYS.triageTarget, from: effectiveBefore.triageTarget, to: dto.triageTarget });
      }
      ops.push(this.upsert(KEYS.triageTarget, dto.triageTarget, by.id));
    }
    if (!ops.length) throw new BadRequestException('Немає змін');
    await this.prisma.$transaction(ops);
    if (changes.length) {
      await this.audit.record({
        action: 'settings_changed',
        user: by,
        objectType: 'settings',
        objectId: 'analysis',
        details: { changes, appliesTo: 'нові аналізи' },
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
