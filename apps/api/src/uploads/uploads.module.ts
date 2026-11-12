import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';

import { AnalysisModule } from '../analysis/analysis.module';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { UploadErrorsFilter, UploadsController } from './uploads.controller';
import { MAX_FILES, UploadsService } from './uploads.service';

/**
 * Ручне завантаження. Файли — у пам'яті (на диск api нічого не пише: знімки живуть лише в Orthanc), ліміт розміру
 * одного файлу — MAX_UPLOAD_MB.
 */
@Module({
  imports: [
    AnalysisModule,
    MulterModule.registerAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        limits: { fileSize: Math.round(config.MAX_UPLOAD_MB * 1024 * 1024), files: MAX_FILES, fields: 10 },
      }),
    }),
  ],
  controllers: [UploadsController],
  providers: [UploadsService, UploadErrorsFilter],
})
export class UploadsModule {}
