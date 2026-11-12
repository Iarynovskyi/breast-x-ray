import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { PacsExportService } from './pacs-export.service';
import { ResultsProcessor } from './results.processor';
import { RESULTS_QUEUE, ResultsQueue } from './results.queue';

/** Результати в Orthanc / PACS (DICOM SR + Secondary Capture), фаза 3. */
@Module({
  imports: [BullModule.registerQueue({ name: RESULTS_QUEUE })],
  providers: [ResultsQueue, ResultsProcessor, PacsExportService],
  exports: [ResultsQueue, PacsExportService],
})
export class ResultsModule {}
