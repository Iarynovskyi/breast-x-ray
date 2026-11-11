import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentSession } from '../auth/http';
import { Roles, SkipTouch } from '../auth/roles';
import type { Session } from '../auth/session.store';
import { LockDto, ReviewStateDto, SaveReviewDto, UnconfirmDto } from './review.dto';
import { ReviewsService } from './reviews.service';

const ip = (req: Request) => req.ip ?? null;

/** Рецензія лікаря: «В роботі», оцінки по станах, висновок, підтвердження. Лише для ролі «лікар». */
@ApiTags('reviews')
@Roles('doctor')
@Controller('studies/:id')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('review')
  @ApiOperation({ summary: 'Стан рецензії: оцінки, висновок, хто підтвердив, «В роботі»' })
  @ApiOkResponse({ type: ReviewStateDto })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: Session): Promise<ReviewStateDto> {
    return this.reviews.get(id, s);
  }

  @Post('lock')
  @HttpCode(200)
  @ApiOperation({
    summary: '«В роботі»: відкрити картку / продовжити / взяти на себе',
    description:
      'Блокування м’яке, на 10 хв; картка продовжує його, поки відкрита. Інший лікар може взяти на себе.',
  })
  @ApiOkResponse({ type: ReviewStateDto })
  lock(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LockDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
  ): Promise<ReviewStateDto> {
    return this.reviews.lock(id, dto.mode, s, ip(req));
  }

  @SkipTouch()
  @Delete('lock')
  @HttpCode(204)
  @ApiOperation({ summary: 'Лікар закрив картку: звільнити своє «В роботі»' })
  @ApiNoContentResponse()
  release(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: Session): Promise<void> {
    return this.reviews.release(id, s);
  }

  @Put('review')
  @ApiOperation({
    summary: 'Автозбереження чернетки: оцінки (повний набір) і висновок',
    description: '409 — підтверджено або в роботі в іншого лікаря. У журнал — раз на 10 хв (review_saved).',
  })
  @ApiOkResponse({ type: ReviewStateDto })
  save(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveReviewDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
  ): Promise<ReviewStateDto> {
    return this.reviews.save(id, dto, s, ip(req));
  }

  @Post('review/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Підтвердити висновок -> статус «Переглянуто»',
    description:
      'Можна передати останні зміни разом із підтвердженням. Повторне підтвердження — 409 з поясненням.',
  })
  @ApiOkResponse({ type: ReviewStateDto })
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveReviewDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
  ): Promise<ReviewStateDto> {
    return this.reviews.confirm(id, dto, s, ip(req));
  }

  @Post('review/unconfirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Скасувати підтвердження (з причиною)',
    description: 'Той самий лікар протягом 24 год або адміністратор з роллю лікаря. Причина — у журнал дій.',
  })
  @ApiOkResponse({ type: ReviewStateDto })
  unconfirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UnconfirmDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
  ): Promise<ReviewStateDto> {
    return this.reviews.unconfirm(id, dto.reason, s, ip(req));
  }
}
