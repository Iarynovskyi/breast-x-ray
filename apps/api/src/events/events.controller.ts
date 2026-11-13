import { Controller, type MessageEvent, Sse } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { filter, from, interval, type Observable, switchMap, take, takeUntil } from 'rxjs';

import { CurrentSession } from '../auth/http';
import { hasRole } from '../auth/roles';
import { type Session, SessionStore } from '../auth/session.store';
import { EventsService } from './events.service';

@ApiTags('events')
@Controller('events')
export class EventsController {
  /** Як часто перевіряти, чи сесія ще жива: після виходу або тайм-ауту потік закривається. */
  static sessionCheckMs = 15_000;

  constructor(
    private readonly events: EventsService,
    private readonly sessions: SessionStore,
  ) {}

  @Sse()
  @ApiProduces('text/event-stream')
  @ApiOperation({
    summary: 'Потік подій (SSE), лише після входу',
    description:
      'Події: study.received, study.analyzed, study.failed, study.updated (data: {studyId, number, status, risk, ' +
      'critical — критичні стани «ймовірно» для сигналу лікарю}); для ролей без «лікаря» risk і critical = null. ping — кожні 25 с. Після виходу чи тайм-ауту сесії потік закривається.',
  })
  stream(@CurrentSession() s: Session): Observable<MessageEvent> {
    const gone = interval(EventsController.sessionCheckMs).pipe(
      switchMap(() => from(this.sessions.alive(s.key))),
      filter((alive) => !alive),
      take(1),
    );
    return this.events.stream(hasRole(s.roles, 'doctor')).pipe(takeUntil(gone));
  }
}
