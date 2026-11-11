import { Controller, Get, Headers, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import {
  HeatmapQueryDto,
  OhifUrlDto,
  StudiesQueryDto,
  StudiesSummaryDto,
  StudyDetailDto,
  StudyListDto,
} from './dto';
import type { CachedImage } from './image-cache';
import { StudiesService } from './studies.service';

function sendPng(res: Response, img: CachedImage, ifNoneMatch: string | undefined): void {
  res.setHeader('ETag', img.etag);
  // знімок пацієнта: лише приватний кеш браузера, без проміжних проксі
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
  constructor(private readonly studies: StudiesService) {}

  @Get()
  @ApiOperation({
    summary: 'Робочий список',
    description:
      'Сортування: нові / в обробці, далі за ризиком (першочергово → переглянути → можна відкласти), потім за часом.',
  })
  @ApiOkResponse({ type: StudyListDto })
  list(@Query() q: StudiesQueryDto): Promise<StudyListDto> {
    return this.studies.list(q);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Лічильники для робочого списку: черги, ризики, в обробці, за 24 год' })
  @ApiOkResponse({ type: StudiesSummaryDto })
  summary(): Promise<StudiesSummaryDto> {
    return this.studies.summary();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Дослідження: аналіз, висновок UA, текст моделі, попередній знімок, динаміка' })
  @ApiOkResponse({ type: StudyDetailDto })
  detail(@Param('id', ParseUUIDPipe) id: string): Promise<StudyDetailDto> {
    return this.studies.detail(id);
  }

  @Get(':id/image')
  @ApiOperation({ summary: 'PNG знімка: 8-бітне зображення, яке бачить модель (до resize і pad)' })
  @ApiProduces('image/png')
  async image(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-none-match') inm: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    sendPng(res, await this.studies.image(id), inm);
  }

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

  @Get(':id/ohif-url')
  @ApiOperation({ summary: 'Посилання на дослідження в OHIF (через локальний проксі viewer)' })
  @ApiOkResponse({ type: OhifUrlDto })
  ohifUrl(@Param('id', ParseUUIDPipe) id: string): Promise<OhifUrlDto> {
    return this.studies.ohifUrl(id);
  }
}
