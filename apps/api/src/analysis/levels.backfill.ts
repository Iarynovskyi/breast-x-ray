import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { withLevels } from '../common/levels';
import type { Prediction, Triage } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { riskOf, riskPolicy, sortRank } from './risk';

export const LEVEL_RULE_VERSION = 'p50-critical-p70-2026-11-13';
const KEY = 'level_rule_version';

@Injectable()
export class LevelsBackfill implements OnApplicationBootstrap {
  private readonly log = new Logger(LevelsBackfill.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.run();
    } catch (e) {
      this.log.warn(`Перерахунок рівнів не вдався: ${(e as Error).message}`);
    }
  }

  async run(force = false): Promise<number | null> {
    const done = await this.prisma.appSetting.findUnique({ where: { key: KEY } });
    if (!force && done?.value === LEVEL_RULE_VERSION) return null;
    const studies = await this.prisma.study.findMany({
      where: { analysisId: { not: null } },
      select: {
        id: true,
        status: true,
        risk: true,
        analysis: { select: { id: true, predictions: true, triageDecision: true } },
      },
    });
    let changed = 0;
    for (const s of studies) {
      const a = s.analysis;
      if (!a) continue;
      const preds = withLevels(a.predictions as unknown as Prediction[]);
      const triage = a.triageDecision ? { decision: a.triageDecision as Triage['decision'] } : null;
      const risk = riskOf(triage, preds, riskPolicy(this.config));
      await this.prisma.analysis.update({
        where: { id: a.id },
        data: { predictions: preds as unknown as Prisma.InputJsonValue },
      });
      if (risk !== s.risk) {
        changed++;
        await this.prisma.study.update({
          where: { id: s.id },
          data: { risk, sortRank: sortRank(s.status, risk) },
        });
      }
    }
    await this.prisma.appSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value: LEVEL_RULE_VERSION },
      update: { value: LEVEL_RULE_VERSION },
    });
    this.log.log(
      `Правило рівнів ${LEVEL_RULE_VERSION}: перераховано ${studies.length} досліджень, ризик змінився в ${changed}`,
    );
    return changed;
  }
}
