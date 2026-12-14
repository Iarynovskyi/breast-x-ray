import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { riskPolicy, riskRuleParams } from '../analysis/risk';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { levelRuleParams } from '../common/levels';
import { inputCheck, radiologistMetrics } from '../common/model-card';
import {
  classAccuracy,
  LOW_ACCURACY_AUROC,
  lowAccuracyClasses,
  MIN_RADIOLOGIST_POSITIVES,
} from '../common/model-quality';
import { SettingsService } from '../settings/settings.service';
import { InferenceClient } from '../inference/inference.client';

function appVersion(): string {
  try {
    return (
      JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version: string }
    ).version;
  } catch {
    return 'unknown';
  }
}
const VERSION = appVersion();

@ApiTags('about')
@Controller('about')
export class AboutController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly inference: InferenceClient,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Версія системи, модель і її метрики, налаштування сортування' })
  async about() {
    const h = await this.inference.health().catch(() => null);
    const card = (h?.model_card ?? {}) as {
      classifier?: { run?: string; arch?: string; params_m?: number; weights_md5?: string };
      nlp?: { decoder?: string };
      metrics?: {
        val_macro_auroc_14?: number;
        val_n_images?: number;
        test_macro_auroc_14?: number;
        test_n_images?: number;
        test_per_class_auroc?: Record<string, number>;
        nih_test?: { macro_auroc_10_classes?: number; n_images?: number };
      };
    };
    const m = card.metrics ?? {};
    const accuracy = classAccuracy(card);
    return {
      version: VERSION,
      facility: this.config.FACILITY_NAME,
      rules: {
        level: levelRuleParams(await this.settings.displayMethod()),
        risk: riskRuleParams(riskPolicy(this.config)),
      },
      lowAccuracy: {
        auroc: LOW_ACCURACY_AUROC,
        minPositives: MIN_RADIOLOGIST_POSITIVES,
        classes: lowAccuracyClasses(accuracy),
        perClass: accuracy ?? {},
      },
      model: h
        ? {
            run: card.classifier?.run ?? null,
            arch: card.classifier?.arch ?? null,
            paramsM: card.classifier?.params_m ?? null,
            md5: card.classifier?.weights_md5?.slice(0, 8) ?? null,
            nlpDecoder: card.nlp?.decoder ?? null,
            inferenceVersion: h.version ?? null,
            valMacroAuroc: m.val_macro_auroc_14 ?? null,
            valImages: m.val_n_images ?? null,
            testMacroAuroc: m.test_macro_auroc_14 ?? null,
            testImages: m.test_n_images ?? null,
            nihMacroAuroc10: m.nih_test?.macro_auroc_10_classes ?? null,
            nihImages: m.nih_test?.n_images ?? null,
            perClassTest: m.test_per_class_auroc ?? null,
            radiologist: radiologistMetrics(card, h.triage_points_test, h.triage_points_test_by_labels),
            inputCheck: inputCheck(card, h.xray_gate),
          }
        : null,
    };
  }
}
