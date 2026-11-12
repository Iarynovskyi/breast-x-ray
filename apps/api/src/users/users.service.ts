import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { type AuditActor, AuditService } from '../audit/audit.service';
import { generatePassword, hashPassword, LOGIN_RE, normalizeLogin, passwordProblem } from '../auth/password';
import { ROLE_LABEL_UK, type Role } from '../auth/roles';
import { SessionStore } from '../auth/session.store';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface UserDto {
  id: string;
  login: string;
  roles: Role[];
  rolesUk: string[];
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  lockedUntil: Date | null;
  createdAt: Date;
}

export function userDto(u: User): UserDto {
  return {
    id: u.id,
    login: u.login,
    roles: u.roles,
    rolesUk: (u.roles as Role[]).map((r) => ROLE_LABEL_UK[r]),
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
    lockedUntil: u.lockedUntil && u.lockedUntil.getTime() > Date.now() ? u.lockedUntil : null,
    createdAt: u.createdAt,
  };
}

/** Користувачі для адміністратора (сторінка адміністрування — фаза 4; зараз API і CLI). */
@Injectable()
export class UsersService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionStore,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<UserDto[]> {
    return (await this.prisma.user.findMany({ orderBy: { login: 'asc' } })).map(userDto);
  }

  private async byId(id: string): Promise<User> {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException('Користувача не знайдено');
    return u;
  }

  /** Пароль не задано — генерується тимчасовий і повертається один раз; при вході його треба змінити. */
  async create(
    by: AuditActor,
    dto: { login: string; roles: Role[]; password?: string },
    ip: string | null,
  ): Promise<{ user: UserDto; temporaryPassword?: string }> {
    const login = normalizeLogin(dto.login);
    if (!LOGIN_RE.test(login)) {
      throw new BadRequestException('Логін: 3–32 символи, латинські малі літери, цифри, «.», «-», «_»');
    }
    const roles = [...new Set(dto.roles)];
    if (!roles.length) throw new BadRequestException('Потрібна хоча б одна роль');
    const temporary = dto.password ? undefined : generatePassword();
    const password = dto.password ?? temporary!;
    const problem = passwordProblem(password, login);
    if (problem) throw new BadRequestException(problem);
    if (await this.prisma.user.findUnique({ where: { login } })) {
      throw new ConflictException('Користувач з таким логіном уже існує');
    }
    const u = await this.prisma.user.create({
      data: { login, roles, passwordHash: await hashPassword(password), mustChangePassword: true },
    });
    await this.audit.record({
      action: 'user_created',
      user: by,
      objectType: 'user',
      objectId: u.id,
      details: { login: u.login, roles, via: 'api' },
      ip,
    });
    return { user: userDto(u), temporaryPassword: temporary };
  }

  async resetPassword(by: AuditActor, id: string, ip: string | null): Promise<{ temporaryPassword: string }> {
    const u = await this.byId(id);
    const temporaryPassword = generatePassword();
    await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: await hashPassword(temporaryPassword),
        mustChangePassword: true,
        failedLogins: 0,
        lockedUntil: null,
        passwordChangedAt: new Date(),
      },
    });
    const closed = await this.sessions.destroyAllForUser(id);
    await this.audit.record({
      action: 'password_reset',
      user: by,
      objectType: 'user',
      objectId: id,
      details: { login: u.login, sessionsClosed: closed, via: 'api' },
      ip,
    });
    return { temporaryPassword };
  }

  /** Чи лишиться в системі активний адміністратор, якщо в користувача id забрати роль admin або вимкнути його. */
  private async isLastActiveAdmin(id: string): Promise<boolean> {
    const admins = await this.prisma.user.findMany({
      where: { isActive: true, roles: { has: 'admin' } },
      select: { id: true },
    });
    return admins.length === 1 && admins[0].id === id;
  }

  async setRoles(by: AuditActor, id: string, roles: Role[], ip: string | null): Promise<UserDto> {
    const next = [...new Set(roles)];
    if (!next.length) throw new BadRequestException('Потрібна хоча б одна роль');
    const u = await this.byId(id);
    const before = u.roles as Role[];
    if (before.includes('admin') && !next.includes('admin') && (await this.isLastActiveAdmin(id))) {
      throw new ConflictException(
        'Це останній активний адміністратор: спершу призначте роль адміністратора іншому користувачу',
      );
    }
    const updated = await this.prisma.user.update({ where: { id }, data: { roles: next } });
    // ролі в сесії фіксуються при вході: закриваємо сесії, щоб нові права діяли одразу
    const closed = await this.sessions.destroyAllForUser(id);
    await this.audit.record({
      action: 'user_roles_changed',
      user: by,
      objectType: 'user',
      objectId: id,
      details: { login: u.login, from: before, to: next, sessionsClosed: closed },
      ip,
    });
    return userDto(updated);
  }

  async setActive(by: AuditActor, id: string, active: boolean, ip: string | null): Promise<UserDto> {
    if (!active && id === by.id) throw new BadRequestException('Не можна вимкнути власний обліковий запис');
    const u = await this.byId(id);
    if (
      !active &&
      u.isActive &&
      (u.roles as Role[]).includes('admin') &&
      (await this.isLastActiveAdmin(id))
    ) {
      throw new ConflictException('Не можна вимкнути останнього активного адміністратора');
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { isActive: active, ...(active ? { failedLogins: 0, lockedUntil: null } : {}) },
    });
    const closed = active ? 0 : await this.sessions.destroyAllForUser(id);
    await this.audit.record({
      action: active ? 'user_enabled' : 'user_disabled',
      user: by,
      objectType: 'user',
      objectId: id,
      details: { login: u.login, sessionsClosed: closed, via: 'api' },
      ip,
    });
    return userDto(updated);
  }
}
