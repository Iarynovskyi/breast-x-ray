import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { AboutController } from './admin/about.controller';
import { AdminController } from './admin/admin.controller';
import { AnalysisModule } from './analysis/analysis.module';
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
import { LevelsBackfill } from './analysis/levels.backfill';
import { PreviousBackfill } from './dynamics/previous.backfill';
import { TrustedProxies } from './common/trusted-proxies';
import { DemoController } from './demo/demo.controller';
import { DemoTruthService } from './demo/demo-truth.service';
import { PrismaModule } from './prisma/prisma.module';
import { RedisService, redisOptions } from './redis/redis.service';
import { ReportPdfService } from './report/report-pdf.service';
import { ReviewsController } from './reviews/reviews.controller';
import { ResultsModule } from './results/results.module';
import { SettingsService } from './settings/settings.service';
import { StatsController } from './stats/stats.controller';
import { StatsService } from './stats/stats.service';
import { ReviewsService } from './reviews/reviews.service';
import { StudiesController } from './studies/studies.controller';
import { StudiesService } from './studies/studies.service';
import { UploadsModule } from './uploads/uploads.module';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';

/** redis://[:пароль@]хост:порт[/db] -> параметри ioredis для BullMQ. */
export function redisConnection(url: string) {
  return { ...redisOptions(url), maxRetriesPerRequest: null };
}

/** Клієнти зовнішніх сервісів, шина подій, Redis, журнал дій і сесії — спільні для всіх модулів. */
@Global()
@Module({
  providers: [
    OrthancClient,
    InferenceClient,
    EventsService,
    RedisService,
    AuditService,
    SessionStore,
    SettingsService,
  ],
  exports: [
    OrthancClient,
    InferenceClient,
    EventsService,
    RedisService,
    AuditService,
    SessionStore,
    SettingsService,
  ],
})
export class CoreModule {}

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
    ResultsModule,
    UploadsModule,
  ],
  controllers: [
    StudiesController,
    ReviewsController,
    EventsController,
    HealthController,
    AuthController,
    UsersController,
    StatsController,
    AdminController,
    AboutController,
    DemoController,
  ],
  providers: [
    StudiesService,
    OrthancPoller,
    LevelsBackfill,
    PreviousBackfill,
    // проксі, яким довіряємо X-Forwarded-For (main.ts): loopback + контейнери web / viewer з DNS compose
    {
      provide: TrustedProxies,
      inject: [APP_CONFIG],
      useFactory: async (c: AppConfig) => {
        const p = new TrustedProxies(c.TRUST_PROXY, c.TRUST_PROXY_HOSTS);
        await p.start();
        return p;
      },
    },
    DemoTruthService,
    AuthService,
    UsersService,
    ReviewsService,
    ReportPdfService,
    StatsService,
    // глобальний guard: усе під /api — лише після входу (крім @Public), ролі, CSRF
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
