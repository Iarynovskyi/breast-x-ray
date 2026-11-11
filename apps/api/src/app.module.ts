import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { AnalysisProcessor } from './analysis/analysis.processor';
import { ANALYSIS_QUEUE, AnalysisQueue } from './analysis/analysis.queue';
import { AuditService } from './audit/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { SessionStore } from './auth/session.store';
import { APP_CONFIG, type AppConfig, ConfigModule } from './config/config';
import { EventsController } from './events/events.controller';
import { EventsService } from './events/events.service';
import { HealthController } from './health/health.controller';
import { InferenceClient } from './inference/inference.client';
import { OrthancClient } from './orthanc/orthanc.client';
import { OrthancPoller } from './orthanc/orthanc.poller';
import { PrismaModule } from './prisma/prisma.module';
import { RedisService, redisOptions } from './redis/redis.service';
import { ReportPdfService } from './report/report-pdf.service';
import { ReviewsController } from './reviews/reviews.controller';
import { ReviewsService } from './reviews/reviews.service';
import { IngestService } from './studies/ingest.service';
import { StudiesController } from './studies/studies.controller';
import { StudiesService } from './studies/studies.service';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';

/** redis://[:пароль@]хост:порт[/db] -> параметри ioredis для BullMQ. */
export function redisConnection(url: string) {
  return { ...redisOptions(url), maxRetriesPerRequest: null };
}

/** Клієнти зовнішніх сервісів, шина подій, Redis, журнал дій і сесії — спільні для всіх модулів. */
@Global()
@Module({
  providers: [OrthancClient, InferenceClient, EventsService, RedisService, AuditService, SessionStore],
  exports: [OrthancClient, InferenceClient, EventsService, RedisService, AuditService, SessionStore],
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
  controllers: [
    StudiesController,
    ReviewsController,
    EventsController,
    HealthController,
    AuthController,
    UsersController,
  ],
  providers: [
    StudiesService,
    IngestService,
    OrthancPoller,
    AuthService,
    UsersService,
    ReviewsService,
    ReportPdfService,
    // глобальний guard: усе під /api — лише після входу (крім @Public), ролі, CSRF
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
