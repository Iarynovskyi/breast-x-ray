import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayNotEmpty,
  IsArray,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Request, Response } from 'express';

import { AuditService } from '../audit/audit.service';
import { CurrentSession } from '../auth/http';
import { PASSWORD_MAX } from '../auth/password';
import { type Role, ROLES, Roles } from '../auth/roles';
import type { Session } from '../auth/session.store';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { AuditAction, AuditObject } from '../generated/prisma/client';
import { AuditAction as AuditActionEnum } from '../generated/prisma/enums';
import { UsersService } from './users.service';

export class CreateUserDto {
  @ApiProperty({ example: 'radiolog1' })
  @IsString()
  @MaxLength(32)
  login!: string;

  @ApiProperty({ enum: ROLES, isArray: true, example: ['doctor'] })
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(ROLES, { each: true })
  roles!: Role[];

  @ApiPropertyOptional({ description: 'не задано — згенерується тимчасовий (показується один раз)' })
  @IsOptional()
  @IsString()
  @MaxLength(PASSWORD_MAX)
  password?: string;
}

/** Усі дії журналу — зі схеми БД (раніше перелік був ручний і не знав дій фаз 3–4). */
const AUDIT_ACTIONS = Object.values(AuditActionEnum) as AuditAction[];

export class RolesDto {
  @ApiProperty({ enum: ROLES, isArray: true, example: ['doctor'] })
  @IsArray()
  @ArrayNotEmpty({ message: 'Потрібна хоча б одна роль' })
  @IsIn(ROLES, { each: true })
  roles!: Role[];
}

export class AuditQueryDto {
  @ApiPropertyOptional({ enum: AUDIT_ACTIONS })
  @IsOptional()
  @IsIn(AUDIT_ACTIONS)
  action?: AuditAction;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  login?: string;

  @ApiPropertyOptional({ enum: ['study', 'user', 'settings'] })
  @IsOptional()
  @IsIn(['study', 'user', 'settings'])
  objectType?: AuditObject;

  @ApiPropertyOptional({ description: 'внутрішній номер дослідження (431 або №0431)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' || typeof value === 'number'
      ? Number(String(value).replace(/[^\d]/g, '')) || undefined
      : undefined,
  )
  @IsInt()
  @Min(1)
  study?: number;

  @ApiPropertyOptional({ description: 'id дослідження / користувача' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  objectId?: string;

  @ApiPropertyOptional({ description: 'ISO-дата: від' })
  @IsOptional()
  @Transform(({ value }) => (value ? new Date(value as string) : undefined))
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'ISO-дата: до' })
  @IsOptional()
  @Transform(({ value }) => (value ? new Date(value as string) : undefined))
  @IsDate()
  to?: Date;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 50, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize: number = 50;
}

const ip = (req: Request) => req.ip ?? null;
const actor = (s: Session) => ({ id: s.userId, login: s.login });

@ApiTags('admin')
@Roles('admin')
@Controller()
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('users')
  @ApiOperation({ summary: 'Користувачі (адміністратор)' })
  list() {
    return this.users.list();
  }

  @Post('users')
  @ApiOperation({ summary: 'Створити користувача; без пароля — тимчасовий, зміна при першому вході' })
  create(@CurrentSession() s: Session, @Body() dto: CreateUserDto, @Req() req: Request) {
    return this.users.create(actor(s), dto, ip(req));
  }

  @Post('users/:id/reset-password')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Скинути пароль: тимчасовий (показується один раз), сесії користувача закриваються',
  })
  resetPassword(@CurrentSession() s: Session, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.users.resetPassword(actor(s), id, ip(req));
  }

  @Post('users/:id/disable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Вимкнути обліковий запис (вхід неможливий, сесії закриваються)' })
  disable(@CurrentSession() s: Session, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.users.setActive(actor(s), id, false, ip(req));
  }

  @Post('users/:id/enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Увімкнути обліковий запис' })
  enable(@CurrentSession() s: Session, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.users.setActive(actor(s), id, true, ip(req));
  }

  @Put('users/:id/roles')
  @ApiOperation({
    summary: 'Змінити ролі користувача; останнього активного адміністратора не можна позбавити ролі admin',
  })
  setRoles(
    @CurrentSession() s: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RolesDto,
    @Req() req: Request,
  ) {
    return this.users.setRoles(actor(s), id, dto.roles, ip(req));
  }

  @Get('audit.csv')
  @ApiOperation({
    summary: 'Журнал дій у CSV з тими самими фільтрами (до 50 000 рядків); експорт — у журнал',
  })
  @ApiProduces('text/csv')
  async auditCsv(
    @Query() q: AuditQueryDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const filters = { ...q } as Partial<AuditQueryDto>;
    delete filters.page;
    delete filters.pageSize;
    const { csv } = await this.audit.csv(filters, actor(s), ip(req), this.config.HOSPITAL_TZ);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mediscan-audit.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.end(csv);
  }

  @Get('audit')
  @ApiOperation({
    summary: 'Журнал дій (адміністратор): фільтри, пагінація, новіші спочатку',
    description: 'Журнал лише для додавання: API не має оновлення чи видалення, у БД їх забороняє тригер.',
  })
  auditLog(@Query() q: AuditQueryDto) {
    return this.audit.query(q);
  }
}
