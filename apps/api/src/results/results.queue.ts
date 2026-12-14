import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { APP_CONFIG, type AppConfig } from '../config/config';

export const RESULTS_QUEUE = 'results';

export type ExportKind = 'ai' | 'confirmed' | 'revoked';

export interface ResultsJob {
  studyId: string;
  kind: ExportKind;
  revoked?: { by: string; at: string; reason: string };
}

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
