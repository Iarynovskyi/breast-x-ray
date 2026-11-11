import { Controller, type MessageEvent, Sse } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Observable } from 'rxjs';

import { EventsService } from './events.service';

@ApiTags('events')
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Sse()
  @ApiProduces('text/event-stream')
  @ApiOperation({
    summary: 'Потік подій (SSE)',
    description:
      'Події: study.received, study.analyzed, study.failed (data: {studyId, number, status, risk}); ' +
      'ping — кожні 25 с, щоб з’єднання не закривалось.',
  })
  stream(): Observable<MessageEvent> {
    return this.events.stream();
  }
}
