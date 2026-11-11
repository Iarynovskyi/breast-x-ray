import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AnalysisQueue } from '../analysis/analysis.queue';
import { Public } from '../auth/roles';
import { InferenceClient } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';

interface Check {
  ok: boolean;
  error?: string;
  [k: string]: unknown;
}

async function check(fn: () => Promise<Record<string, unknown>>): Promise<Check> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: AnalysisQueue,
    private readonly orthanc: OrthancClient,
    private readonly inference: InferenceClient,
  ) {}

  /** Без входу: лише загальний статус (healthcheck контейнера, моніторинг) — без версій і адрес. */
  @Public()
  @Get()
  @ApiOperation({ summary: 'Загальний стан (без входу): ok / degraded. 503 — якщо щось недоступне' })
  async health(@Res({ passthrough: true }) res: Response): Promise<{ status: string }> {
    const full = await this.collect();
    res.status(full.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: full.status };
  }

  @Get('details')
  @ApiOperation({
    summary: 'Стан сервісів після входу: БД, Redis (черга), Orthanc, модель. 503 — якщо щось недоступне',
  })
  async details(@Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const full = await this.collect();
    res.status(full.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return full;
  }

  private async collect(): Promise<Record<string, unknown> & { status: string }> {
    const [db, redis, orthanc, inference] = await Promise.all([
      check(async () => {
        await this.prisma.$queryRaw`SELECT 1`;
        return {};
      }),
      check(async () => ({ queue: await this.queue.counts() })),
      check(async () => {
        const s = await this.orthanc.system();
        return { version: s.Version, aet: s.DicomAet, dicomPort: s.DicomPort };
      }),
      check(async () => {
        const info = await this.inference.modelInfo();
        return { ...info };
      }),
    ]);
    const ok = db.ok && redis.ok && orthanc.ok && inference.ok;
    return { status: ok ? 'ok' : 'degraded', db, redis, orthanc, inference };
  }
}
