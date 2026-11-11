import { Inject, Injectable, Logger } from '@nestjs/common';

import { AnalysisQueue } from '../analysis/analysis.queue';
import { parseDicomDateTime, studyLabel } from '../common/format';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { EventsService } from '../events/events.service';
import type { Study } from '../generated/prisma/client';
import { OrthancClient, OrthancError } from '../orthanc/orthanc.client';
import { patientIdHash } from '../patients/pseudonym';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Прийом досліджень з Orthanc: створює Patient (псевдонім) і Study, зв'язує з попереднім дослідженням пацієнта,
 * ставить аналіз у чергу. Усі кроки ідемпотентні (унікальні orthancId / idHash, jobId черги = studyId), тож
 * повторна обробка тих самих змін після рестарту нічого не задвоює.
 * PatientID / PatientName з DICOM використовуються лише для HMAC і ніде не зберігаються й не логуються.
 */
@Injectable()
export class IngestService {
  private readonly log = new Logger(IngestService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly events: EventsService,
    private readonly queue: AnalysisQueue,
  ) {}

  /** NewStudy: дослідження з'являється в робочому списку зі статусом «новий». null — його вже немає в Orthanc. */
  async onNewStudy(orthancId: string): Promise<Study | null> {
    const existing = await this.prisma.study.findUnique({ where: { orthancId } });
    if (existing) return existing;
    let s;
    try {
      s = await this.orthanc.study(orthancId);
    } catch (e) {
      if (e instanceof OrthancError && e.status === 404) {
        this.log.warn(`Дослідження ${orthancId} уже видалено з Orthanc — пропускаю`);
        return null;
      }
      throw e;
    }
    const uid = s.MainDicomTags.StudyInstanceUID ?? orthancId;
    const idHash = patientIdHash(this.config.PATIENT_ID_SECRET, s.PatientMainDicomTags?.PatientID, uid);
    const patient = await this.prisma.patient.upsert({ where: { idHash }, create: { idHash }, update: {} });
    let study: Study;
    try {
      study = await this.prisma.study.create({
        data: {
          patientId: patient.id,
          orthancId,
          studyInstanceUid: uid,
          studyDate: parseDicomDateTime(s.MainDicomTags.StudyDate, s.MainDicomTags.StudyTime, {
            timeZone: this.config.HOSPITAL_TZ,
            offset: s.MainDicomTags.TimezoneOffsetFromUTC,
          }),
          source: 'dicom',
        },
      });
    } catch (e) {
      // той самий StudyInstanceUID під іншим Orthanc ID (повторне надсилання після видалення) або гонка
      const again = await this.prisma.study.findFirst({
        where: { OR: [{ orthancId }, { studyInstanceUid: uid }] },
      });
      if (again) return again;
      throw e;
    }
    await this.relinkPrevious(patient.id);
    this.log.log(`Прийнято ${studyLabel(study.number)} (пацієнт ${patient.code})`);
    this.events.emit({
      type: 'study.received',
      studyId: study.id,
      number: study.number,
      status: 'received',
      risk: null,
    });
    return study;
  }

  /** StableStudy: усі інстанції прийнято — ставимо на аналіз (якщо ще не аналізували). */
  async onStableStudy(orthancId: string): Promise<void> {
    const study = await this.onNewStudy(orthancId);
    if (study && study.status === 'received') await this.queue.enqueue(study.id);
  }

  /**
   * previousStudyId = найновіше попереднє дослідження того самого пацієнта (за датою з DICOM, інакше — за часом
   * надходження). Перераховується для всіх досліджень пацієнта: знімок може прийти не в хронологічному порядку.
   */
  async relinkPrevious(patientId: string): Promise<void> {
    const studies = await this.prisma.study.findMany({
      where: { patientId },
      select: { id: true, number: true, studyDate: true, receivedAt: true, previousStudyId: true },
    });
    const key = (s: (typeof studies)[number]) => (s.studyDate ?? s.receivedAt).getTime();
    studies.sort((a, b) => key(a) - key(b) || a.number - b.number);
    for (let i = 0; i < studies.length; i++) {
      const prev = i > 0 ? studies[i - 1].id : null;
      if (studies[i].previousStudyId !== prev) {
        await this.prisma.study.update({ where: { id: studies[i].id }, data: { previousStudyId: prev } });
      }
    }
  }
}
