import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { PacsExportService } from './pacs-export.service';
import { RESULTS_QUEUE, type ResultsJob } from './results.queue';

/** Воркер надсилання результатів у Orthanc / PACS: по одному (теплова карта рахується на CPU). */
@Processor(RESULTS_QUEUE, { concurrency: 1 })
export class ResultsProcessor extends WorkerHost {
  private readonly log = new Logger(ResultsProcessor.name);

  constructor(private readonly exporter: PacsExportService) {
    super();
  }

  async process(job: Job<ResultsJob>): Promise<void> {
    await this.exporter.export(job.data);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<ResultsJob> | undefined, err: Error): void {
    if (!job) return;
    const final = job.attemptsMade >= (job.opts.attempts ?? 1);
    this.log[final ? 'error' : 'warn'](
      `Результати для PACS (${job.data.kind}): спроба ${job.attemptsMade} невдала — ${err.message}`,
    );
  }
}
