import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { ResultsModule } from '../results/results.module';
import { IngestService } from '../studies/ingest.service';
import { AnalysisProcessor } from './analysis.processor';
import { ANALYSIS_QUEUE, AnalysisQueue } from './analysis.queue';

/** Прийом з Orthanc, черга й воркер аналізу (воркер після аналізу перевіряє нові знімки — тому прийом тут же). */
@Module({
  imports: [BullModule.registerQueue({ name: ANALYSIS_QUEUE }), ResultsModule],
  providers: [AnalysisQueue, AnalysisProcessor, IngestService],
  exports: [AnalysisQueue, IngestService],
})
export class AnalysisModule {}
