import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { APP_CONFIG, type AppConfig } from '../config/config';

export const RESULTS_QUEUE = 'results';

/** ai — результат моделі; confirmed — підтверджений лікарем; revoked — підтвердження скасовано (нова версія SR). */
export type ExportKind = 'ai' | 'confirmed' | 'revoked';

export interface ResultsJob {
  studyId: string;
  kind: ExportKind;
  /** Для revoked: хто, коли (ISO) і чому скасував. */
  revoked?: { by: string; at: string; reason: string };
}

/**
 * Черга надсилання результатів у Orthanc / PACS (DICOM SR + Secondary Capture). Окремо від HTTP-запиту лікаря:
 * генерація теплової карти й C-STORE можуть тривати десятки секунд; 3 спроби з паузою.
 */
@Injectable()
export class ResultsQueue {
  constructor(
    @InjectQueue(RESULTS_QUEUE) readonly queue: Queue<ResultsJob>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async enqueue(studyId: string, kind: ExportKind, revoked?: ResultsJob['revoked']): Promise<void> {
    await this.queue.add(
      'export',
      { studyId, kind, revoked },
      {
        jobId: `${studyId}-${kind}-${Date.now()}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: Math.max(this.config.ANALYSIS_BACKOFF_MS, 50) },
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    );
  }
}
