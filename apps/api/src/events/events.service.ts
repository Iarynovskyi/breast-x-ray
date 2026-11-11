import { Injectable, type MessageEvent } from '@nestjs/common';
import { interval, map, merge, type Observable, Subject } from 'rxjs';

export type StudyEventType = 'study.received' | 'study.analyzed' | 'study.failed';

export interface StudyEvent {
  type: StudyEventType;
  studyId: string;
  number: number;
  status: string;
  risk: string | null;
}

/** Шина подій для SSE (GET /api/events). Один процес api — тож достатньо Subject у пам'яті. */
@Injectable()
export class EventsService {
  private readonly subject = new Subject<StudyEvent>();
  /** Інтервал службового «ping», щоб проксі не закривали тихе з'єднання. */
  static heartbeatMs = 25_000;

  emit(event: StudyEvent): void {
    this.subject.next(event);
  }

  events(): Observable<StudyEvent> {
    return this.subject.asObservable();
  }

  stream(): Observable<MessageEvent> {
    const events = this.subject.pipe(map((e): MessageEvent => ({ type: e.type, data: e })));
    const ping = interval(EventsService.heartbeatMs).pipe(
      map((): MessageEvent => ({ type: 'ping', data: {} })),
    );
    return merge(events, ping);
  }
}
