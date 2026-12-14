import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { ResultsModule } from '../results/results.module';
import { IngestService } from '../studies/ingest.service';
import { AnalysisProcessor } from './analysis.processor';
import { ANALYSIS_QUEUE, AnalysisQueue } from './analysis.queue';

@Module({
  imports: [BullModule.registerQueue({ name: ANALYSIS_QUEUE }), ResultsModule],
  providers: [AnalysisQueue, AnalysisProcessor, IngestService],
  exports: [AnalysisQueue, IngestService],
})
export class AnalysisModule {}
