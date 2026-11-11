import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';

import { AnalysisProcessor } from './analysis/analysis.processor';
import { ANALYSIS_QUEUE, AnalysisQueue } from './analysis/analysis.queue';
import { APP_CONFIG, type AppConfig, ConfigModule } from './config/config';
import { EventsController } from './events/events.controller';
import { EventsService } from './events/events.service';
import { HealthController } from './health/health.controller';
import { InferenceClient } from './inference/inference.client';
import { OrthancClient } from './orthanc/orthanc.client';
import { OrthancPoller } from './orthanc/orthanc.poller';
import { PrismaModule } from './prisma/prisma.module';
import { IngestService } from './studies/ingest.service';
import { StudiesController } from './studies/studies.controller';
import { StudiesService } from './studies/studies.service';

/** redis://[:пароль@]хост:порт[/db] -> параметри ioredis для BullMQ. */
export function redisConnection(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null,
  };
}

/** Клієнти зовнішніх сервісів і шина подій — спільні для всіх модулів. */
@Global()
@Module({
  providers: [OrthancClient, InferenceClient, EventsService],
  exports: [OrthancClient, InferenceClient, EventsService],
})
export class CoreModule {}

@Module({
  imports: [BullModule.registerQueue({ name: ANALYSIS_QUEUE })],
  providers: [AnalysisQueue, AnalysisProcessor],
  exports: [AnalysisQueue],
})
export class AnalysisModule {}

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    CoreModule,
    BullModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        connection: redisConnection(config.REDIS_URL),
        prefix: config.QUEUE_PREFIX,
      }),
    }),
    AnalysisModule,
  ],
  controllers: [StudiesController, EventsController, HealthController],
  providers: [StudiesService, IngestService, OrthancPoller],
})
export class AppModule {}
