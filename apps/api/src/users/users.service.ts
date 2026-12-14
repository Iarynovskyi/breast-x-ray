import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { type AuditActor, AuditService } from '../audit/audit.service';
import { generatePassword, hashPassword, LOGIN_RE, normalizeLogin, passwordProblem } from '../auth/password';
import { type Role } from '../auth/roles';
import { SessionStore } from '../auth/session.store';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { apiError } from '../common/api-error';

export interface UserDto {
  id: string;
  login: string;
  roles: Role[];
  locale: string;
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
    locale: u.locale,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
    lockedUntil: u.lockedUntil && u.lockedUntil.getTime() > Date.now() ? u.lockedUntil : null,
    createdAt: u.createdAt,
  };
}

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
    if (!u) throw new NotFoundException(apiError('USER_NOT_FOUND', 'User not found'));
    return u;
  }

  async create(
    by: AuditActor,
    dto: { login: string; roles: Role[]; password?: string },
    ip: string | null,
  ): Promise<{ user: UserDto; temporaryPassword?: string }> {
    const login = normalizeLogin(dto.login);
    if (!LOGIN_RE.test(login)) {
      throw new BadRequestException(
        apiError('USER_BAD_LOGIN', 'Login: 3-32 characters, lowercase Latin letters, digits, “.”, “-”, “_”'),
      );
    }
    const roles = [...new Set(dto.roles)];
    if (!roles.length)
      throw new BadRequestException(apiError('USER_NO_ROLES', 'At least one role is required'));
    const temporary = dto.password ? undefined : generatePassword();
    const password = dto.password ?? temporary!;
    const problem = passwordProblem(password, login);
    if (problem) throw new BadRequestException(problem);
    if (await this.prisma.user.findUnique({ where: { login } })) {
      throw new ConflictException(apiError('USER_EXISTS', 'A user with this login already exists'));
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

  private async isLastActiveAdmin(id: string): Promise<boolean> {
    const admins = await this.prisma.user.findMany({
      where: { isActive: true, roles: { has: 'admin' } },
      select: { id: true },
    });
    return admins.length === 1 && admins[0].id === id;
  }

  async setRoles(by: AuditActor, id: string, roles: Role[], ip: string | null): Promise<UserDto> {
    const next = [...new Set(roles)];
    if (!next.length)
      throw new BadRequestException(apiError('USER_NO_ROLES', 'At least one role is required'));
    const u = await this.byId(id);
    const before = u.roles as Role[];
    if (before.includes('admin') && !next.includes('admin') && (await this.isLastActiveAdmin(id))) {
      throw new ConflictException(
        apiError(
          'USER_LAST_ADMIN_ROLE',
          'This is the last active administrator: give the administrator role to another user first',
        ),
      );
    }
    const updated = await this.prisma.user.update({ where: { id }, data: { roles: next } });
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
    if (!active && id === by.id) {
      throw new BadRequestException(apiError('USER_DISABLE_SELF', 'You cannot disable your own account'));
    }
    const u = await this.byId(id);
    if (
      !active &&
      u.isActive &&
      (u.roles as Role[]).includes('admin') &&
      (await this.isLastActiveAdmin(id))
    ) {
      throw new ConflictException(
        apiError('USER_LAST_ADMIN_DISABLE', 'You cannot disable the last active administrator'),
      );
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
