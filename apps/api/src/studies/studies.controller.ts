import { Controller, Get, Headers, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentSession } from '../auth/http';
import { hasRole, Roles } from '../auth/roles';
import type { Session } from '../auth/session.store';

import {
  HeatmapQueryDto,
  OhifUrlDto,
  ReportPdfQueryDto,
  StudiesQueryDto,
  StudiesSummaryDto,
  StudyDetailDto,
  StudyListDto,
} from './dto';
import type { CachedImage } from './image-cache';
import { type PdfKind, ReportPdfService } from '../report/report-pdf.service';
import { ReviewsService } from '../reviews/reviews.service';
import { StudiesService } from './studies.service';

function sendPng(res: Response, img: CachedImage, ifNoneMatch: string | undefined): void {
  res.setHeader('ETag', img.etag);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (ifNoneMatch === img.etag) {
    res.status(304).end();
    return;
  }
  res.type('image/png').send(img.body);
}

@ApiTags('studies')
@Controller('studies')
export class StudiesController {
  constructor(
    private readonly studies: StudiesService,
    private readonly reviews: ReviewsService,
    private readonly pdf: ReportPdfService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Робочий список',
    description:
      'Сортування: нові / в обробці, далі за ризиком (першочергово → переглянути → можна відкласти), потім за часом.',
  })
  @ApiOkResponse({ type: StudyListDto })
  list(@Query() q: StudiesQueryDto, @CurrentSession() s: Session): Promise<StudyListDto> {
    return this.studies.list(q, hasRole(s.roles, 'doctor'));
  }

  @Get('summary')
  @ApiOperation({ summary: 'Лічильники для робочого списку: черги, ризики, в обробці, за 24 год' })
  @ApiOkResponse({ type: StudiesSummaryDto })
  summary(@CurrentSession() s: Session): Promise<StudiesSummaryDto> {
    return this.studies.summary(hasRole(s.roles, 'doctor'));
  }

  @Roles('doctor')
  @Get(':id')
  @ApiOperation({ summary: 'Дослідження: аналіз, висновок UA, текст моделі, попередній знімок, динаміка' })
  @ApiOkResponse({ type: StudyDetailDto })
  async detail(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentSession() s: Session,
  ): Promise<StudyDetailDto> {
    const d = await this.studies.detail(id, s.locale);
    return { ...d, review: await this.reviews.get(id, s) };
  }

  @Roles('doctor')
  @Get(':id/image')
  @ApiOperation({ summary: 'PNG знімка: 8-бітне зображення, яке бачить модель (до resize і pad)' })
  @ApiProduces('image/png')
  async image(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-none-match') inm: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const img = await this.studies.image(id);
    res.setHeader('X-Image-Source', img.source);
    sendPng(res, img, inm);
  }

  @Roles('doctor')
  @Get(':id/heatmap')
  @ApiOperation({ summary: 'Маска Grad-CAM для стану: сіра PNG 0..255 у розмірі /image' })
  @ApiParam({ name: 'id' })
  @ApiQuery({ name: 'class', type: Number, description: 'id стану 0..13' })
  @ApiProduces('image/png')
  async heatmap(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: HeatmapQueryDto,
    @Headers('if-none-match') inm: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    sendPng(res, await this.studies.heatmap(id, q.class), inm);
  }

  @Roles('doctor')
  @Get(':id/report.pdf')
  @ApiOperation({
    summary: 'PDF-звіт підтвердженого дослідження (лише лікар); експорт пишеться в журнал дій',
    description:
      'Без імені та PatientID пацієнта, якщо не ввімкнено PDF_PATIENT_DETAILS. heatmap: додати теплову карту стану.',
  })
  @ApiProduces('application/pdf')
  async reportPdf(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: ReportPdfQueryDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.sendPdf(id, q, s, req, res, 'confirmed');
  }

  @Roles('doctor')
  @Get(':id/system-report.pdf')
  @ApiOperation({
    summary: 'PDF-звіт системи для непідтвердженого дослідження (лише лікар); експорт пишеться в журнал дій',
    description:
      'Той самий макет без висновку лікаря: червона плашка й водяний знак «Результат системи, не підтверджено лікарем». ' +
      '409: висновок уже підтверджено або аналізу немає. heatmap: стан для теплової карти (інакше головна знахідка).',
  })
  @ApiProduces('application/pdf')
  async systemReportPdf(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: ReportPdfQueryDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.sendPdf(id, q, s, req, res, 'system');
  }

  private async sendPdf(
    id: string,
    q: ReportPdfQueryDto,
    s: Session,
    req: Request,
    res: Response,
    kind: PdfKind,
  ): Promise<void> {
    const r = await this.pdf.build(
      id,
      q.heatmap ?? null,
      { id: s.userId, login: s.login },
      req.ip ?? null,
      q.lang ?? s.locale,
      kind,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Report-Id', r.reportId);
    res.end(r.buffer);
  }

  @Roles('doctor')
  @Get(':id/ohif-url')
  @ApiOperation({
    summary: 'Посилання на дослідження в OHIF (через проксі viewer); відкриття пишеться в журнал дій',
  })
  @ApiOkResponse({ type: OhifUrlDto })
  ohifUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentSession() s: Session,
    @Req() req: Request,
  ): Promise<OhifUrlDto> {
    return this.studies.ohifUrl(id, { id: s.userId, login: s.login }, req.ip ?? null);
  }
}
