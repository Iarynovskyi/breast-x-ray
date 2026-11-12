import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProduces, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import type { Request, Response } from 'express';

import { CurrentSession } from '../auth/http';
import { Roles } from '../auth/roles';
import type { Session } from '../auth/session.store';
import { StatsService } from './stats.service';

export class PeriodQueryDto {
  @ApiProperty({ example: '2026-11-06', description: 'початок періоду (дата в поясі лікарні), включно' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from: YYYY-MM-DD' })
  from!: string;

  @ApiProperty({ example: '2026-11-12', description: 'кінець періоду, включно' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to: YYYY-MM-DD' })
  to!: string;
}

/** Статистика (лікар і адміністратор); експорт оцінок у CSV — лише адміністратор. */
@ApiTags('stats')
@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Roles('doctor', 'admin')
  @Get()
  @ApiOperation({
    summary: 'Статистика за період: дослідження, медіана до перегляду, «можна відкласти», згода з моделлю',
  })
  @ApiOkResponse()
  get(@Query() q: PeriodQueryDto) {
    return this.stats.stats(q);
  }

  @Roles('admin')
  @Get('verdicts.csv')
  @ApiOperation({
    summary: 'CSV оцінок лікарів по станах (без PatientID, імен і текстів коментарів); експорт — у журнал',
  })
  @ApiProduces('text/csv')
  async csv(
    @Query() q: PeriodQueryDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const { csv } = await this.stats.verdictsCsv(q, { id: s.userId, login: s.login }, req.ip ?? null);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mediscan-verdicts-${q.from}_${q.to}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(csv);
  }
}
