import { Injectable, Logger } from '@nestjs/common';

import type { AuditAction, AuditObject, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditActor {
  id: string;
  login: string;
}

export interface AuditEntry {
  action: AuditAction;
  /** null — дія без користувача (CLI, невдалий вхід з невідомим логіном, системний тайм-аут). */
  user?: AuditActor | null;
  objectType?: AuditObject;
  objectId?: string;
  /** Без даних пацієнта: номери досліджень, причини, лічильники. */
  details?: Record<string, unknown>;
  ip?: string | null;
}

export interface AuditQuery {
  action?: AuditAction;
  userId?: string;
  login?: string;
  objectType?: AuditObject;
  objectId?: string;
  from?: Date;
  to?: Date;
  page: number;
  pageSize: number;
}

export interface AuditRow {
  id: string;
  at: Date;
  userId: string | null;
  login: string | null;
  action: AuditAction;
  objectType: AuditObject | null;
  objectId: string | null;
  details: unknown;
  ip: string | null;
}

/**
 * Журнал дій (append-only). У сервісі навмисно немає методів оновлення чи видалення, а в БД їх забороняє тригер.
 * Помилка запису журналу не ламає дію користувача, але потрапляє в лог сервера (без деталей).
 */
@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');

  constructor(private readonly prisma: PrismaService) {}

  async record(e: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: e.action,
          userId: e.user?.id ?? null,
          login: e.user?.login ?? null,
          objectType: e.objectType ?? null,
          objectId: e.objectId ?? null,
          details: (e.details ?? {}) as Prisma.InputJsonValue,
          ip: e.ip ?? null,
        },
      });
    } catch (err) {
      this.log.error(`не вдалося записати дію ${e.action}: ${(err as Error).message}`);
    }
  }

  async query(q: AuditQuery): Promise<{ items: AuditRow[]; total: number; page: number; pageSize: number }> {
    const where: Prisma.AuditLogWhereInput = {};
    if (q.action) where.action = q.action;
    if (q.userId) where.userId = q.userId;
    if (q.login) where.login = q.login.toLowerCase();
    if (q.objectType) where.objectType = q.objectType;
    if (q.objectId) where.objectId = q.objectId;
    if (q.from || q.to) where.at = { gte: q.from, lte: q.to };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => ({ ...r, id: r.id.toString() })),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }
}
