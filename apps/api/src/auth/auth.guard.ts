import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { APP_CONFIG, type AppConfig } from '../config/config';
import { type AuthedRequest, MUTATING, originAllowed, sessionToken } from './http';
import { ALLOW_PENDING_PASSWORD, hasRole, IS_PUBLIC, type Role, ROLES_KEY, SKIP_TOUCH } from './roles';
import { safeEqual, SessionStore } from './session.store';

/**
 * Глобальний guard: усе під /api вимагає сесії, крім маршрутів з @Public().
 *  1) сесія з cookie (прострочена закривається і записується в журнал);
 *  2) для POST / PUT / PATCH / DELETE — Origin (якщо є) і токен CSRF у заголовку X-CSRF-Token;
 *  3) поки пароль не змінено після скидання — доступні лише me, logout, зміна пароля;
 *  4) ролі з @Roles();
 *  5) змінюючий запит — це активність користувача: продовжує тайм-аут неактивності.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const mutating = MUTATING.has(req.method);
    if (mutating && !originAllowed(req, this.config)) {
      throw new ForbiddenException({ message: 'Запит з іншого сайту відхилено', code: 'BAD_ORIGIN' });
    }
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    let session = await this.sessions.get(sessionToken(req));
    if (!session) throw new UnauthorizedException({ message: 'Потрібно увійти', code: 'UNAUTHENTICATED' });

    if (mutating) {
      const token = req.headers['x-csrf-token'];
      if (typeof token !== 'string' || !safeEqual(token, session.csrf)) {
        throw new ForbiddenException({
          message: 'Недійсний токен захисту від підробки запиту. Оновіть сторінку.',
          code: 'CSRF',
        });
      }
    }
    if (
      session.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, targets)
    ) {
      throw new ForbiddenException({
        message: 'Спершу змініть пароль: його скинув адміністратор',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (roles?.length && !hasRole(session.roles, ...roles)) {
      throw new ForbiddenException({ message: 'Недостатньо прав для цієї дії', code: 'FORBIDDEN_ROLE' });
    }
    if (mutating && !this.reflector.getAllAndOverride<boolean>(SKIP_TOUCH, targets)) {
      session = await this.sessions.touch(session);
    }
    req.auth = session;
    return true;
  }
}
