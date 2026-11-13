import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { APP_CONFIG, type AppConfig } from '../config/config';

export const ANALYSIS_QUEUE = 'analysis';

export type AnalysisReason = 'initial' | 'better_view';

/**
 * Пріоритет у черзі аналізу (BullMQ: менше — раніше). Ручне завантаження — першим: біля апарата чекає лаборант, а
 * черга одна (модель на CPU, concurrency 1). Без пріоритету ручний знімок після пачки знімків з апарата чекав їх
 * усіх — 30–60 с (ручне тестування, 14.11.2026). Повторний аналіз (краща проєкція) — останнім.
 */
export const ANALYSIS_PRIORITY = { upload: 1, device: 5, better_view: 10 } as const;
export type AnalysisSource = 'upload' | 'device';

export interface AnalysisJob {
  studyId: string;
  /** Чому аналіз: перший або повторний (надійшла краща проєкція, фаза 3). */
  reason?: AnalysisReason;
}

/**
 * Постановка аналізу в чергу BullMQ: jobId = studyId, тож повторна постановка того самого дослідження ігнорується.
 * Повторний аналіз (краща проєкція) — окремий jobId з часом постановки.
 */
@Injectable()
export class AnalysisQueue {
  constructor(
    @InjectQueue(ANALYSIS_QUEUE) readonly queue: Queue<AnalysisJob>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async enqueue(
    studyId: string,
    reason: AnalysisReason = 'initial',
    source: AnalysisSource = 'device',
  ): Promise<void> {
    await this.queue.add(
      'analyze',
      { studyId, reason },
      {
        priority: reason === 'better_view' ? ANALYSIS_PRIORITY.better_view : ANALYSIS_PRIORITY[source],
        jobId: reason === 'initial' ? studyId : `${studyId}-${reason}-${Date.now()}`,
        attempts: this.config.ANALYSIS_ATTEMPTS,
        backoff: { type: 'exponential', delay: this.config.ANALYSIS_BACKOFF_MS },
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    );
  }

  async counts(): Promise<Record<string, number>> {
    return this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
  }
}
