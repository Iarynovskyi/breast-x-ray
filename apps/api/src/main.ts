import 'reflect-metadata';

import { type INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module';
import { ApiErrorFilter } from './common/api-error';
import { TrustedProxies } from './common/trusted-proxies';
import { APP_CONFIG, type AppConfig } from './config/config';

export function configureApp(app: INestApplication): void {
  const express = app.getHttpAdapter().getInstance() as { set(k: string, v: unknown): void };
  const proxies = app.get(TrustedProxies);
  express.set('trust proxy', proxies.trust);
  express.set('x-powered-by', false);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new ApiErrorFilter());
  app.enableShutdownHooks();
  const doc = new DocumentBuilder()
    .setTitle('MediScan API')
    .setDescription(
      'Робочий список рентгенограм, результати моделі, рецензія лікаря, PDF, журнал дій. ' +
        'Усе, крім POST /api/auth/login і GET /api/health, лише після входу (cookie ms_session); змінюючі ' +
        'запити із заголовком X-CSRF-Token. Не є медичним виробом: рішення приймає лікар.',
    )
    .setVersion('0.2.0')
    .addCookieAuth('ms_session')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc));
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  const config = app.get<AppConfig>(APP_CONFIG);
  await app.listen(config.PORT);
  new Logger('Bootstrap').log(`API: http://localhost:${config.PORT}/api, Swagger: /api/docs`);
}

if (require.main === module) {
  void bootstrap();
}
