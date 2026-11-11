import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';
import { IngestService } from '../studies/ingest.service';
import { OrthancClient } from './orthanc.client';

const CURSOR_ID = 1;

/**
 * Опитування журналу змін Orthanc (/changes) кожні ORTHANC_POLL_MS.
 * Курсор (останній оброблений Seq) зберігається в БД після кожної сторінки змін: після рестарту опитування
 * продовжується з того самого місця. Обробка кожної зміни ідемпотентна, тож повтор сторінки після збою
 * нічого не задвоює.
 */
@Injectable()
export class OrthancPoller implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(OrthancPoller.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private lastError = '';

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly ingest: IngestService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.ORTHANC_POLL_ENABLED) return;
    this.log.log(`Опитування Orthanc кожні ${this.config.ORTHANC_POLL_MS} мс`);
    this.schedule(0);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.pollOnce()
        .catch((e: Error) => {
          // однакову помилку (Orthanc ще стартує) не повторюємо в лозі на кожному тіку
          if (e.message !== this.lastError) this.log.warn(`Опитування Orthanc: ${e.message}`);
          this.lastError = e.message;
        })
        .finally(() => this.schedule(this.config.ORTHANC_POLL_MS));
    }, delay);
  }

  async cursor(): Promise<number> {
    const row = await this.prisma.orthancCursor.findUnique({ where: { id: CURSOR_ID } });
    return row?.lastSeq ?? 0;
  }

  private async saveCursor(lastSeq: number): Promise<void> {
    await this.prisma.orthancCursor.upsert({
      where: { id: CURSOR_ID },
      create: { id: CURSOR_ID, lastSeq },
      update: { lastSeq },
    });
  }

  /** Один прохід: усі нові зміни до кінця журналу. Повертає кількість оброблених змін. */
  async pollOnce(): Promise<void> {
    let since = await this.cursor();
    if (since > 0) {
      const last = await this.orthanc.lastSeq();
      if (last < since) {
        this.log.warn(
          `Журнал змін Orthanc коротший за курсор (${last} < ${since}) — базу Orthanc скинуто, читаю з початку`,
        );
        since = 0;
        await this.saveCursor(0);
      }
    }
    for (;;) {
      const page = await this.orthanc.changes(since, 100);
      for (const ch of page.Changes) {
        if (ch.ResourceType !== 'Study') continue;
        if (ch.ChangeType === 'NewStudy') await this.ingest.onNewStudy(ch.ID);
        else if (ch.ChangeType === 'StableStudy') await this.ingest.onStableStudy(ch.ID);
      }
      if (page.Last > since) {
        since = page.Last;
        await this.saveCursor(since);
      }
      this.lastError = '';
      if (page.Done || page.Changes.length === 0) return;
    }
  }
}
