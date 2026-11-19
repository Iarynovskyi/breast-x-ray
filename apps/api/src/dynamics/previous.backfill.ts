import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { IngestService } from '../studies/ingest.service';

/**
 * При старті api — перерахунок «попереднього знімка» всіх пацієнтів за правилом dynamics/previous.ts. Старі зв'язки
 * (до 19.11.2026) вказували на будь-яке попереднє дослідження, зокрема ненадійне. Змінюються лише неправильні
 * зв'язки; повторний запуск нічого не міняє.
 */
@Injectable()
export class PreviousBackfill implements OnApplicationBootstrap {
  private readonly log = new Logger(PreviousBackfill.name);

  constructor(private readonly ingest: IngestService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const changed = await this.ingest.relinkAllPrevious();
      if (changed) this.log.log(`Попередній знімок для динаміки: виправлено зв'язків — ${changed}`);
    } catch (e) {
      this.log.warn(`Перерахунок попередніх знімків не вдався: ${(e as Error).message}`);
    }
  }
}
