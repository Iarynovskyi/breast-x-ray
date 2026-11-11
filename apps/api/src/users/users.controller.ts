import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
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
import type { Request } from 'express';

import { AuditService } from '../audit/audit.service';
import { CurrentSession } from '../auth/http';
import { PASSWORD_MAX } from '../auth/password';
import { type Role, ROLES, Roles } from '../auth/roles';
import type { Session } from '../auth/session.store';
import type { AuditAction, AuditObject } from '../generated/prisma/client';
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

const AUDIT_ACTIONS: AuditAction[] = [
  'login',
  'login_failed',
  'logout',
  'session_expired',
  'password_changed',
  'user_created',
  'user_disabled',
  'user_enabled',
  'password_reset',
  'study_opened',
  'study_taken_over',
  'review_saved',
  'review_confirmed',
  'review_unconfirmed',
  'pdf_exported',
  'ohif_opened',
];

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

  @Get('audit')
  @ApiOperation({
    summary: 'Журнал дій (адміністратор): фільтри, пагінація, новіші спочатку',
    description: 'Журнал лише для додавання: API не має оновлення чи видалення, у БД їх забороняє тригер.',
  })
  auditLog(@Query() q: AuditQueryDto) {
    return this.audit.query(q);
  }
}
