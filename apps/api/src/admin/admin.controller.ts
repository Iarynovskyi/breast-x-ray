import { Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import type { Request } from 'express';

import { AnalysisQueue } from '../analysis/analysis.queue';
import { CurrentSession } from '../auth/http';
import { Roles } from '../auth/roles';
import type { Session } from '../auth/session.store';
import { studyLabel } from '../common/format';
import { inputCheck, radiologistMetrics } from '../common/model-card';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { InferenceClient, type InferenceHealth } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { parsePacsDestination } from '../results/pacs-export.service';
import { ResultsQueue } from '../results/results.queue';
import { DISPLAY_METHODS } from '../common/levels';
import { SettingsService, THRESHOLD_METHODS, TRIAGE_TARGETS } from '../settings/settings.service';

export class SettingsDto {
  @ApiPropertyOptional({ enum: THRESHOLD_METHODS })
  @IsOptional()
  @IsIn(THRESHOLD_METHODS)
  thresholdMethod?: string;

  @ApiPropertyOptional({ enum: TRIAGE_TARGETS })
  @IsOptional()
  @IsIn(TRIAGE_TARGETS)
  triageTarget?: string;

  @ApiPropertyOptional({
    enum: DISPLAY_METHODS,
    description: 'поріг показу: risk (як для сортування) або spec90',
  })
  @IsOptional()
  @IsIn(DISPLAY_METHODS)
  displayMethod?: string;
}

async function check<T>(fn: () => Promise<T>): Promise<({ ok: true } & T) | { ok: false; error: string }> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

type Card = {
  classifier?: Record<string, unknown>;
  nlp?: Record<string, unknown>;
  metrics?: Record<string, unknown> & { nih_test?: Record<string, unknown> };
  license_note?: string;
};

@ApiTags('admin')
@Roles('admin')
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly inference: InferenceClient,
    private readonly settings: SettingsService,
    private readonly orthanc: OrthancClient,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly analysisQueue: AnalysisQueue,
    private readonly resultsQueue: ResultsQueue,
  ) {}

  private defaults(h: InferenceHealth | null): { thresholdMethod: string; triageTarget: string } {
    return {
      thresholdMethod: h?.threshold_method ?? 'f1',
      triageTarget: h?.triage_target ? h.triage_target.toFixed(2) : '0.98',
    };
  }

  @Get('model')
  @ApiOperation({
    summary: 'Картка моделі з сервісу моделі: версія, метрики, md5, режими порогів і сортування',
  })
  async model() {
    let h: InferenceHealth;
    try {
      h = await this.inference.health();
    } catch (e) {
      return { available: false, error: (e as Error).message };
    }
    const card = (h.model_card ?? {}) as Card;
    const c = card.classifier ?? {};
    const m = card.metrics ?? {};
    const nih = m.nih_test ?? {};
    return {
      available: true,
      inferenceVersion: h.version ?? null,
      device: h.device ?? null,
      classifier: {
        run: c.run ?? null,
        arch: c.arch ?? null,
        paramsM: c.params_m ?? null,
        weightsMd5: c.weights_md5 ?? null,
        promotedAt: c.promoted_at ?? null,
      },
      nlp: { decoder: card.nlp?.decoder ?? null, loaded: h.nlp_loaded ?? null },
      metrics: {
        valMacroAuroc: m.val_macro_auroc_14 ?? null,
        valImages: m.val_n_images ?? null,
        testMacroAuroc: m.test_macro_auroc_14 ?? null,
        testImages: m.test_n_images ?? null,
        nihMacroAuroc10: nih.macro_auroc_10_classes ?? null,
        nihImages: nih.n_images ?? null,
        perClassTest: m.test_per_class_auroc ?? null,
      },
      radiologist: radiologistMetrics(card, h.triage_points_test, h.triage_points_test_by_labels),
      inputCheck: inputCheck(card, h.xray_gate),
      guardVersion: h.input_guard_version ?? null,
      runtimeInSync: (h as { runtime_in_sync?: boolean }).runtime_in_sync ?? null,
      defaults: this.defaults(h),
      thresholdMethods: h.threshold_methods ?? [...THRESHOLD_METHODS],
      triagePoints: h.triage_points ?? {},
      licenseNote: card.license_note ?? null,
    };
  }

  @Get('settings')
  @ApiOperation({
    summary:
      'Налаштування аналізу: задані адміністратором, чинні, і з якими налаштуваннями оцінено дослідження',
  })
  async getSettings() {
    const h = await this.inference.health().catch(() => null);
    const s = await this.settings.get();
    const d = this.defaults(h);
    const usage = await this.prisma.analysis.groupBy({
      by: ['thresholdMethod', 'triageTarget', 'displayMethod'],
      where: { currentOf: { isNot: null } },
      _count: { _all: true },
    });
    return {
      ...s,
      effective: {
        thresholdMethod: s.thresholdMethod ?? d.thresholdMethod,
        triageTarget: s.triageTarget ?? d.triageTarget,
      },
      defaults: d,
      usage: usage
        .map((u) => ({
          thresholdMethod: u.thresholdMethod,
          triageTarget: u.triageTarget,
          displayMethod: u.displayMethod ?? 'risk',
          studies: typeof u._count === 'object' ? (u._count._all ?? 0) : 0,
        }))
        .sort((a, b) => b.studies - a.studies),
    };
  }

  @Put('settings')
  @ApiOperation({
    summary: 'Змінити режим порогу і / або ціль сортування (діє на нові аналізи; у журнал)',
  })
  async putSettings(@CurrentSession() se: Session, @Body() dto: SettingsDto, @Req() req: Request) {
    const h = await this.inference.health().catch(() => null);
    const s = await this.settings.get();
    const d = this.defaults(h);
    await this.settings.set(
      { id: se.userId, login: se.login },
      dto,
      {
        thresholdMethod: s.thresholdMethod ?? d.thresholdMethod,
        triageTarget: s.triageTarget ?? d.triageTarget,
      },
      req.ip ?? null,
    );
    return this.getSettings();
  }

  @Get('connections')
  @ApiOperation({
    summary: 'Стан Orthanc, моделі, Redis і БД; DICOM-вузол; останнє дослідження; PACS (лише показ)',
  })
  async connections() {
    const [orthanc, inference, redis, db, last, lastDevice, lastExport] = await Promise.all([
      check(async () => {
        const s = await this.orthanc.system();
        return { version: s.Version, aet: s.DicomAet, dicomPort: s.DicomPort };
      }),
      check(async () => {
        const h = await this.inference.health();
        return { version: h.version ?? null, device: h.device ?? null };
      }),
      check(async () => {
        await this.redis.ping();
        return {
          analysisQueue: await this.analysisQueue.counts(),
          resultsQueue: await this.resultsQueue.queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
        };
      }),
      check(async () => {
        await this.prisma.$queryRaw`SELECT 1`;
        return {};
      }),
      this.prisma.study.findFirst({ orderBy: { receivedAt: 'desc' } }),
      this.prisma.study.findFirst({ where: { source: 'dicom' }, orderBy: { receivedAt: 'desc' } }),
      this.prisma.pacsExport.findFirst({ orderBy: { createdAt: 'desc' } }),
    ]);
    const dest = parsePacsDestination(this.config.PACS_DESTINATION);
    const study = (s: typeof last) =>
      s ? { numberLabel: studyLabel(s.number), receivedAt: s.receivedAt, source: s.source } : null;
    return {
      orthanc,
      inference,
      redis,
      db,
      lastStudy: study(last),
      lastDeviceStudy: study(lastDevice),
      publicUrl: this.config.PUBLIC_URL,
      pacs: {
        resultsToPacs: this.config.RESULTS_TO_PACS,
        resultsLang: this.config.RESULTS_LANG,
        destination: dest ? `${dest.aet}@${dest.host}:${dest.port}` : null,
        lastExport: lastExport
          ? {
              at: lastExport.createdAt,
              kind: lastExport.kind,
              stored: (lastExport.orthancIds as string[]).length > 0,
              forwardedAt: lastExport.forwardedAt,
              error: lastExport.error,
            }
          : null,
        envKeys: ['RESULTS_TO_PACS', 'RESULTS_LANG', 'PACS_DESTINATION'],
      },
    };
  }
}
