import { Injectable, Logger } from '@nestjs/common';

import type { AuditAction, AuditObject, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_LANG, type Lang, type MessageKey, MESSAGES } from '../i18n/messages';

function auditText(lang: Lang, action: string): string {
  const key = `audit.${action}` as MessageKey;
  return key in MESSAGES[lang] ? MESSAGES[lang][key] : action;
}

export interface AuditActor {
  id: string;
  login: string;
}

export interface AuditEntry {
  action: AuditAction;
  user?: AuditActor | null;
  objectType?: AuditObject;
  objectId?: string;
  details?: Record<string, unknown>;
  ip?: string | null;
}

export interface AuditQuery {
  action?: AuditAction;
  study?: number;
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

  private async where(q: Omit<AuditQuery, 'page' | 'pageSize'>): Promise<Prisma.AuditLogWhereInput> {
    const where: Prisma.AuditLogWhereInput = {};
    if (q.action) where.action = q.action;
    if (q.userId) where.userId = q.userId;
    if (q.login) where.login = q.login.toLowerCase();
    if (q.objectType) where.objectType = q.objectType;
    if (q.objectId) where.objectId = q.objectId;
    if (q.study !== undefined) {
      const s = await this.prisma.study.findUnique({ where: { number: q.study }, select: { id: true } });
      where.objectType = 'study';
      where.objectId = s?.id ?? '00000000-0000-0000-0000-000000000000';
    }
    if (q.from || q.to) where.at = { gte: q.from, lte: q.to };
    return where;
  }

  async csv(
    q: Omit<AuditQuery, 'page' | 'pageSize'>,
    by: AuditActor,
    ip: string | null,
    timeZone: string,
    lang: Lang = DEFAULT_LANG,
  ): Promise<{ csv: string; rows: number }> {
    const rows = await this.prisma.auditLog.findMany({
      where: await this.where(q),
      orderBy: { id: 'desc' },
      take: 50_000,
    });
    const fmt = (d: Date) => d.toLocaleString('sv-SE', { timeZone, hour12: false }).replace('T', ' ');
    const cell = (v: string) => {
      const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = ['id,at,login,action,text,object_type,object_id,details,ip'];
    for (const r of rows) {
      lines.push(
        [
          r.id.toString(),
          fmt(r.at),
          r.login ?? '',
          r.action,
          auditText(lang, r.action),
          r.objectType ?? '',
          r.objectId ?? '',
          JSON.stringify(r.details),
          r.ip ?? '',
        ]
          .map(cell)
          .join(','),
      );
    }
    const filters = Object.fromEntries(
      Object.entries(q)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]),
    );
    await this.record({
      action: 'audit_exported',
      user: by,
      details: { rows: rows.length, filters, lang },
      ip,
    });
    return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, rows: rows.length };
  }

  async query(q: AuditQuery): Promise<{ items: AuditRow[]; total: number; page: number; pageSize: number }> {
    const where = await this.where(q);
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
