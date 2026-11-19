import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

import { studyLabel } from '../common/format';
import { withLevels } from '../common/levels';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { EventsService } from '../events/events.service';
import { Prisma } from '../generated/prisma/client';
import { InferenceClient, InferenceError } from '../inference/inference.client';
import { imageInstanceCount } from '../orthanc/frontal';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import { ResultsQueue } from '../results/results.queue';
import { SettingsService } from '../settings/settings.service';
import { IngestService } from '../studies/ingest.service';
import { ANALYSIS_QUEUE, type AnalysisJob } from './analysis.queue';
import { criticalLikely, riskOf, riskPolicy, sortRank } from './risk';

/**
 * Воркер аналізу: 1 одночасне завдання (модель на CPU), 3 спроби з експоненційною паузою (ANALYSIS_ATTEMPTS /
 * ANALYSIS_BACKOFF_MS). Відмова сервісу моделі через вхід (HTTP 4xx) і дослідження без рентгену не повторюються.
 * Кожен аналіз — новий рядок analyses: попередній позначається supersededAt і лишається в історії (фаза 3).
 */
@Processor(ANALYSIS_QUEUE, { concurrency: 1 })
export class AnalysisProcessor extends WorkerHost {
  private readonly log = new Logger(AnalysisProcessor.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly inference: InferenceClient,
    private readonly events: EventsService,
    private readonly ingest: IngestService,
    private readonly results: ResultsQueue,
    private readonly settings: SettingsService,
  ) {
    super();
  }

  async process(job: Job<AnalysisJob>): Promise<void> {
    const study = await this.prisma.study.findUnique({ where: { id: job.data.studyId } });
    if (!study || ['done', 'unreliable', 'reviewed'].includes(study.status)) return;
    await this.prisma.study.update({ where: { id: study.id }, data: { status: 'analyzing', error: null } });
    const t0 = performance.now();
    const series = await this.orthanc.seriesOfStudy(study.orthancId);
    const target = await this.orthanc.firstXrayInstance(study.orthancId, series);
    if (!target) throw new UnrecoverableError('У дослідженні немає рентгенограми (Modality CR / DX)');
    const { instanceId, viewPosition } = target;
    const dicom = await this.orthanc.instanceFile(instanceId);
    let res;
    try {
      // пороги й ціль сортування — поточні налаштування адміністратора (діють на нові аналізи)
      res = await this.inference.analyzeDicom(dicom, await this.settings.analysisOptions());
    } catch (e) {
      if (e instanceof InferenceError && e.client) {
        throw new UnrecoverableError(`Сервіс моделі відхилив знімок: ${e.message}`);
      }
      throw e;
    }
    const processingMs = Math.round(performance.now() - t0);
    const info = await this.inference.modelInfo();
    // рівні станів — за правилом API (common/levels.ts); рівень сервісу моделі лишається в model_level
    const predictions = withLevels(res.predictions);
    const risk = riskOf(res.triage, predictions, riskPolicy(this.config));
    const status = res.unreliable ? 'unreliable' : 'done';
    const json = (v: unknown) => v as Prisma.InputJsonValue;
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.analysis.updateMany({
        where: { studyId: study.id, supersededAt: null },
        data: { supersededAt: now },
      });
      const a = await tx.analysis.create({
        data: {
          studyId: study.id,
          reason: job.data.reason ?? 'initial',
          instanceOrthancId: instanceId,
          viewPosition,
          modelVersion: info.modelVersion,
          thresholdMethod: res.threshold_method ?? info.thresholdMethod,
          predictions: json(predictions),
          triageScore: res.triage?.score ?? null,
          triageThreshold: res.triage?.threshold ?? null,
          triageDecision: res.triage?.decision ?? null,
          triageTarget: res.triage?.target_sensitivity ?? null,
          inputWarnings: json(res.input_warnings),
          unreliable: res.unreliable,
          oodScore: res.ood_score,
          reportText: res.global_report,
          removedSentences: json(res.removed_sentences),
          imageWidth: res.image.width,
          imageHeight: res.image.height,
          dicomInfo: json(res.dicom),
          processingMs,
        },
      });
      await tx.study.update({
        where: { id: study.id },
        data: {
          analysisId: a.id,
          status,
          risk,
          viewPosition,
          unreliable: res.unreliable,
          sortRank: sortRank(status, risk),
          knownInstances: imageInstanceCount(series),
          error: null,
        },
      });
    });
    this.log.log(`${studyLabel(study.number)}: ${status}, ризик ${risk}, ${processingMs} мс`);
    // надійний знімок стає «попереднім» для пізніших знімків пацієнта, ненадійний — перестає (dynamics/previous.ts)
    await this.ingest.relinkPrevious(study.patientId);
    const critical = risk === 'high' ? criticalLikely(predictions, riskPolicy(this.config)) : [];
    this.events.emit({
      type: 'study.analyzed',
      studyId: study.id,
      number: study.number,
      status,
      risk,
      critical: critical.length ? critical : null,
    });
    if (this.config.RESULTS_TO_PACS === 'ai') await this.results.enqueue(study.id, 'ai');
    // знімки, що надійшли, поки йшов аналіз
    await this.ingest.checkNewImages(study.id);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<AnalysisJob> | undefined, err: Error): Promise<void> {
    if (!job) return;
    const final = err.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
    const study = await this.prisma.study.findUnique({
      where: { id: job.data.studyId },
      include: { analysis: true },
    });
    if (!study) return;
    if (!final) {
      this.log.warn(
        `${studyLabel(study.number)}: спроба ${job.attemptsMade} невдала (${err.message}), повтор`,
      );
      return;
    }
    const error = err.name === 'UnrecoverableError' ? err.message : `Аналіз не вдався: ${err.message}`;
    if (study.analysis && job.data.reason && job.data.reason !== 'initial') {
      // повторний аналіз не вдався: лишається попередній результат
      const status = study.analysis.unreliable ? 'unreliable' : 'done';
      await this.prisma.study.update({
        where: { id: study.id },
        data: { status, sortRank: sortRank(status, study.risk), error: `Повторний аналіз: ${error}` },
      });
      this.log.error(`${studyLabel(study.number)}: повторний аналіз не вдався — ${error}`);
      this.events.emit({
        type: 'study.updated',
        studyId: study.id,
        number: study.number,
        status,
        risk: study.risk,
      });
      return;
    }
    await this.prisma.study.update({
      where: { id: study.id },
      data: { status: 'failed', risk: null, sortRank: sortRank('failed', null), error },
    });
    await this.ingest.relinkPrevious(study.patientId);
    this.log.error(`${studyLabel(study.number)}: помилка аналізу — ${error}`);
    this.events.emit({
      type: 'study.failed',
      studyId: study.id,
      number: study.number,
      status: 'failed',
      risk: null,
    });
  }
}
