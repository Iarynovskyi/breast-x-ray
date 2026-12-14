import { Injectable, type MessageEvent } from '@nestjs/common';
import { interval, map, merge, type Observable, Subject } from 'rxjs';

export type StudyEventType = 'study.received' | 'study.analyzed' | 'study.failed' | 'study.updated';

export interface StudyEvent {
  type: StudyEventType;
  studyId: string;
  number: number;
  status: string;
  risk: string | null;
  critical?: string[] | null;
}

@Injectable()
export class EventsService {
  private readonly subject = new Subject<StudyEvent>();
  static heartbeatMs = 25_000;

  emit(event: StudyEvent): void {
    this.subject.next(event);
  }

  events(): Observable<StudyEvent> {
    return this.subject.asObservable();
  }

  stream(withResults = true): Observable<MessageEvent> {
    const events = this.subject.pipe(
      map((e): MessageEvent => ({
        type: e.type,
        data: withResults ? e : { ...e, risk: null, critical: null },
      })),
    );
    const ping = interval(EventsService.heartbeatMs).pipe(
      map((): MessageEvent => ({ type: 'ping', data: {} })),
    );
    return merge(events, ping);
  }
}
