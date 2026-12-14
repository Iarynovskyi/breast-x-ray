import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';

import { APP_CONFIG, type AppConfig } from '../config/config';
import { type Lang, LANGS } from '../i18n/messages';
import { AuthService, type MeDto } from './auth.service';
import { clearSessionCookie, cookieSecure, CurrentSession, sessionToken, setSessionCookie } from './http';
import { PASSWORD_MAX } from './password';
import { AllowPendingPassword, hasRole, Public, type Role, ROLES } from './roles';
import { type Session, SessionStore } from './session.store';
import { apiError } from '../common/api-error';

export class LoginDto {
  @ApiProperty({ example: 'radiolog1' })
  @IsString()
  @MaxLength(64)
  login!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD_MAX)
  password!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD_MAX)
  currentPassword!: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(1)
  @MaxLength(PASSWORD_MAX)
  newPassword!: string;
}

export class ProfileDto {
  @ApiProperty({ enum: LANGS, description: 'мова інтерфейсу і PDF' })
  @IsIn(LANGS)
  locale!: Lang;
}

export class CheckQueryDto {
  @ApiPropertyOptional({ enum: ROLES, description: 'потрібна роль (для OHIF doctor)' })
  @IsOptional()
  @IsIn(ROLES)
  role?: Role;
}

export class MeResponseDto {
  @ApiProperty({ description: 'id, login, roles, mustChangePassword, locale' }) user!: MeDto['user'];
  @ApiProperty({ description: 'надсилати в заголовку X-CSRF-Token для POST / PUT / PATCH / DELETE' })
  csrfToken!: string;
  @ApiProperty({ description: 'строки сесії: idleExpiresAt, absoluteExpiresAt, idleTimeoutSec, warnSec' })
  session!: MeDto['session'];
}

const ip = (req: Request) => req.ip ?? null;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Вхід: cookie сесії (httpOnly, SameSite=Strict) + токен CSRF у відповіді',
    description:
      'Помилка однакова для невідомого логіна і неправильного пароля (401). Після 5 невдалих спроб логін ' +
      'блокується на 15 хв (429). Тіло лише JSON.',
  })
  @ApiOkResponse({ type: MeResponseDto })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    if (!req.is('application/json'))
      throw new UnsupportedMediaTypeException(apiError('JSON_EXPECTED', 'JSON expected'));
    const { token, session } = await this.auth.login(dto.login, dto.password, ip(req));
    setSessionCookie(res, token, cookieSecure(req, this.config));
    return this.auth.me(session);
  }

  @AllowPendingPassword()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Вихід: сесія закривається на сервері, cookie видаляється' })
  @ApiNoContentResponse()
  async logout(
    @CurrentSession() s: Session,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(s, ip(req));
    clearSessionCookie(res, cookieSecure(req, this.config));
  }

  @AllowPendingPassword()
  @Get('me')
  @ApiOperation({ summary: 'Поточний користувач, ролі, токен CSRF і строки сесії (не продовжує сесію)' })
  @ApiOkResponse({ type: MeResponseDto })
  me(@CurrentSession() s: Session): MeDto {
    return this.auth.me(s);
  }

  @AllowPendingPassword()
  @Patch('me')
  @ApiOperation({ summary: 'Профіль користувача: мова інтерфейсу (en / uk); зміна пишеться в журнал' })
  @ApiOkResponse({ type: MeResponseDto })
  async updateMe(@CurrentSession() s: Session, @Body() dto: ProfileDto, @Req() req: Request): Promise<MeDto> {
    return this.auth.me(await this.auth.setLocale(s, dto.locale, ip(req)));
  }

  @AllowPendingPassword()
  @Post('heartbeat')
  @HttpCode(200)
  @ApiOperation({ summary: 'Користувач активний (рух миші, клавіатура): продовжує тайм-аут неактивності' })
  @ApiOkResponse({ type: MeResponseDto })
  heartbeat(@CurrentSession() s: Session): MeDto {
    return this.auth.me(s);
  }

  @AllowPendingPassword()
  @Post('password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Зміна власного пароля (≥ 10 символів). Інші сесії користувача закриваються' })
  @ApiOkResponse({ type: MeResponseDto })
  async changePassword(
    @CurrentSession() s: Session,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ): Promise<MeDto> {
    return this.auth.me(await this.auth.changePassword(s, dto.currentPassword, dto.newPassword, ip(req)));
  }

  @Public()
  @Get('check')
  @ApiOperation({ summary: 'Перевірка сесії і ролі для проксі OHIF (nginx auth_request)' })
  async check(@Query() q: CheckQueryDto, @Req() req: Request, @Res() res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const s = await this.sessions.get(sessionToken(req));
    if (!s) {
      res.status(401).end();
      return;
    }
    if (s.mustChangePassword || (q.role && !hasRole(s.roles, q.role))) {
      res.status(403).end();
      return;
    }
    await this.sessions.touch(s, 60_000);
    res.status(204).end();
  }
}
