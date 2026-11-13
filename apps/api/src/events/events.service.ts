import { Injectable, type MessageEvent } from '@nestjs/common';
import { interval, map, merge, type Observable, Subject } from 'rxjs';

/** study.updated — рецензія: «В роботі», збережено, підтверджено / скасовано. */
export type StudyEventType = 'study.received' | 'study.analyzed' | 'study.failed' | 'study.updated';

export interface StudyEvent {
  type: StudyEventType;
  studyId: string;
  number: number;
  status: string;
  risk: string | null;
  /** study.analyzed «першочергово»: критичні стани «ймовірно» (укр.) — для звукового / візуального сигналу лікарю. */
  critical?: string[] | null;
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

  /** withResults=false (лаборант, адміністратор без ролі лікаря) — без ризику: лише статуси. */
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
