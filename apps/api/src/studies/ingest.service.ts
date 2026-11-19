import { Inject, Injectable, Logger } from '@nestjs/common';

import { AnalysisQueue } from '../analysis/analysis.queue';
import { AuditService } from '../audit/audit.service';
import { OPAQUE_PID_RE } from '../common/dicom';
import { parseDicomDateTime, studyLabel } from '../common/format';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { previousLinks } from '../dynamics/previous';
import { EventsService } from '../events/events.service';
import type { Study } from '../generated/prisma/client';
import { imageInstanceCount, isMediScanSeries, viewRank } from '../orthanc/frontal';
import { OrthancClient, OrthancError, type OrthancSeries } from '../orthanc/orthanc.client';
import { patientIdHash } from '../patients/pseudonym';
import { PrismaService } from '../prisma/prisma.service';

/** Що зроблено з новими знімками в уже проаналізованому дослідженні (для тестів і журналу). */
export type ExtraImagesOutcome = 'none' | 'reanalysis' | 'recorded' | 'after_review';

/**
 * Прийом досліджень з Orthanc: створює Patient (псевдонім) і Study, зв'язує з попереднім дослідженням пацієнта,
 * ставить аналіз у чергу. Усі кроки ідемпотентні (унікальні orthancId / idHash, jobId черги = studyId), тож
 * повторна обробка тих самих змін після рестарту нічого не задвоює.
 * PatientID / PatientName з DICOM використовуються лише для HMAC і ніде не зберігаються й не логуються.
 *
 * Фаза 3:
 *  - ручне завантаження: рядок uploads створюється ДО відправки в Orthanc, тож тут пацієнт і джерело (manual)
 *    беруться з нього за StudyInstanceUID — без гонок;
 *  - серії результатів MediScan (SR, Secondary Capture) ігноруються: дослідження лише з ними не створюється, нові
 *    знімки в них не рахуються;
 *  - нові знімки після аналізу: краща проєкція — повторний аналіз (попередній лишається в історії), інакше — запис у
 *    журнал; після підтвердження — лише позначка в картці.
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
    private readonly audit: AuditService,
  ) {}

  /** SeriesInstanceUID серій, які MediScan уже надсилав (для дослідження з таким UID). */
  private async exportedSeriesUids(studyInstanceUid: string): Promise<Set<string>> {
    const rows = await this.prisma.pacsExport.findMany({
      where: { study: { studyInstanceUid } },
      select: { srSeriesUid: true, scSeriesUid: true },
    });
    return new Set(
      rows.flatMap((r) => [r.srSeriesUid, r.scSeriesUid]).filter((x): x is string => Boolean(x)),
    );
  }

  /** Пацієнт для нового дослідження: з очікуваного завантаження, за непрозорим PatientID або за HMAC(PatientID). */
  private async patientFor(uid: string, patientIdTag: string | undefined) {
    const upload = await this.prisma.upload.findFirst({
      where: { studyInstanceUid: uid },
      orderBy: { createdAt: 'asc' },
      select: { patientId: true },
    });
    if (upload) return { patientId: upload.patientId, manual: true };
    const opaque = OPAQUE_PID_RE.exec((patientIdTag ?? '').trim());
    if (opaque) {
      const p = await this.prisma.patient.findUnique({ where: { opaqueId: opaque[1] } });
      if (p) return { patientId: p.id, manual: true };
    }
    const idHash = patientIdHash(this.config.PATIENT_ID_SECRET, patientIdTag, uid);
    const patient = await this.prisma.patient.upsert({ where: { idHash }, create: { idHash }, update: {} });
    return { patientId: patient.id, manual: false };
  }

  /** NewStudy: дослідження з'являється в робочому списку зі статусом «новий». null — його немає або лише MediScan. */
  async onNewStudy(orthancId: string): Promise<Study | null> {
    const existing = await this.prisma.study.findUnique({ where: { orthancId } });
    if (existing) return existing;
    let s;
    let series: OrthancSeries[];
    try {
      s = await this.orthanc.study(orthancId);
      series = await this.orthanc.seriesOfStudy(orthancId);
    } catch (e) {
      if (e instanceof OrthancError && e.status === 404) {
        this.log.warn(`Дослідження ${orthancId} уже видалено з Orthanc — пропускаю`);
        return null;
      }
      throw e;
    }
    const uid = s.MainDicomTags.StudyInstanceUID ?? orthancId;
    const known = await this.exportedSeriesUids(uid);
    if (series.length > 0 && series.every((x) => isMediScanSeries(x, known))) {
      // результати MediScan без знімка (напр. повернулися з PACS): нове дослідження не створюємо
      this.log.log(`Дослідження ${orthancId}: лише серії MediScan AI — пропускаю`);
      return null;
    }
    const { patientId, manual } = await this.patientFor(uid, s.PatientMainDicomTags?.PatientID);
    let study: Study;
    try {
      study = await this.prisma.study.create({
        data: {
          patientId,
          orthancId,
          studyInstanceUid: uid,
          studyDate: parseDicomDateTime(s.MainDicomTags.StudyDate, s.MainDicomTags.StudyTime, {
            timeZone: this.config.HOSPITAL_TZ,
            offset: s.MainDicomTags.TimezoneOffsetFromUTC,
          }),
          source: manual ? 'manual' : 'dicom',
          knownInstances: imageInstanceCount(series, known),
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
    await this.linkUploads(study);
    await this.relinkPrevious(patientId);
    const code = (await this.prisma.patient.findUnique({ where: { id: patientId } }))?.code;
    this.log.log(`Прийнято ${studyLabel(study.number)} (пацієнт ${code}, ${manual ? 'вручну' : 'апарат'})`);
    this.events.emit({
      type: 'study.received',
      studyId: study.id,
      number: study.number,
      status: 'received',
      risk: null,
    });
    return study;
  }

  /** Завантаження з цим StudyInstanceUID, ще не прив'язані до дослідження. */
  async linkUploads(study: Pick<Study, 'id' | 'studyInstanceUid'>): Promise<void> {
    await this.prisma.upload.updateMany({
      where: { studyInstanceUid: study.studyInstanceUid, studyId: null },
      data: { studyId: study.id },
    });
  }

  /**
   * Ручне завантаження одного зображення (JPEG / PNG -> DICOM): дослідження складається рівно з цього знімка, тож
   * чекати StableStudy (StableAge 3 с + опитування /changes) не потрібно — одразу в чергу з пріоритетом завантаження.
   * StableStudy, що прийде пізніше, нічого не задвоїть (jobId = studyId, статус уже не «received»).
   */
  async onSingleImageUploaded(orthancStudyId: string): Promise<Study | null> {
    const study = await this.onNewStudy(orthancStudyId);
    if (study?.status === 'received') await this.queue.enqueue(study.id, 'initial', 'upload');
    return study;
  }

  /** StableStudy: усі інстанції прийнято — аналіз (якщо ще не аналізували) або перевірка нових знімків. */
  async onStableStudy(orthancId: string): Promise<void> {
    const study = await this.onNewStudy(orthancId);
    if (!study) return;
    if (study.status === 'received') {
      await this.queue.enqueue(study.id, 'initial', study.source === 'manual' ? 'upload' : 'device');
      return;
    }
    await this.checkNewImages(study.id);
  }

  /**
   * Нові знімки (інстанції без серій MediScan) у дослідженні, яке вже проаналізовано:
   *  - підтверджене лікарем — позначка в картці, статус не змінюється (лікар вирішує сам);
   *  - краща проєкція (фронтальна замість бічної / невідомої) — повторний аналіз, попередній лишається в історії;
   *  - інакше — лише запис «отримано додаткові знімки» в журнал.
   * Поки аналіз триває, нічого не робить: воркер викличе перевірку після завершення.
   */
  async checkNewImages(studyId: string): Promise<ExtraImagesOutcome> {
    const study = await this.prisma.study.findUnique({ where: { id: studyId }, include: { analysis: true } });
    if (!study || study.status === 'received' || study.status === 'analyzing') return 'none';
    let series: OrthancSeries[];
    try {
      series = await this.orthanc.seriesOfStudy(study.orthancId);
    } catch (e) {
      if (e instanceof OrthancError && e.status === 404) return 'none';
      throw e;
    }
    const count = imageInstanceCount(series, await this.exportedSeriesUids(study.studyInstanceUid));
    await this.linkUploads(study);
    if (study.knownInstances === 0) {
      // 0 — ще не рахували (дослідження з часів до фази 3): лише запам'ятати поточну кількість, без висновків
      await this.prisma.study.update({ where: { id: study.id }, data: { knownInstances: count } });
      return 'none';
    }
    if (count <= study.knownInstances) {
      if (count < study.knownInstances) {
        await this.prisma.study.update({ where: { id: study.id }, data: { knownInstances: count } });
      }
      return 'none';
    }
    const added = count - study.knownInstances;
    const target = await this.orthanc.firstXrayInstance(study.orthancId, series);
    const a = study.analysis;
    const better = Boolean(
      target &&
      (!a ||
        (target.instanceId !== a.instanceOrthancId &&
          viewRank(target.viewPosition) < viewRank(a.viewPosition))),
    );
    const base = { number: study.number, added, total: count };
    const view = { from: a?.viewPosition ?? null, to: target?.viewPosition ?? null };
    let outcome: ExtraImagesOutcome;
    if (study.status === 'reviewed') {
      await this.prisma.study.update({
        where: { id: study.id },
        data: {
          knownInstances: count,
          newImagesAfterReview: { increment: added },
          newImagesAfterReviewAt: new Date(),
        },
      });
      await this.audit.record({
        action: 'study_extra_images',
        objectType: 'study',
        objectId: study.id,
        details: { ...base, afterReview: true, betterView: better, ...view },
      });
      outcome = 'after_review';
    } else if (better) {
      await this.prisma.study.update({
        where: { id: study.id },
        data: { knownInstances: count, status: 'received', sortRank: 0, error: null },
      });
      await this.audit.record({
        action: 'study_reanalyzed',
        objectType: 'study',
        objectId: study.id,
        details: { ...base, reason: 'better_view', ...view },
      });
      await this.queue.enqueue(study.id, 'better_view');
      outcome = 'reanalysis';
    } else {
      await this.prisma.study.update({ where: { id: study.id }, data: { knownInstances: count } });
      await this.audit.record({
        action: 'study_extra_images',
        objectType: 'study',
        objectId: study.id,
        details: { ...base, afterReview: false, betterView: false, ...view },
      });
      outcome = 'recorded';
    }
    this.log.log(`${studyLabel(study.number)}: +${added} знімків — ${outcome}`);
    const after = await this.prisma.study.findUniqueOrThrow({ where: { id: study.id } });
    this.events.emit({
      type: 'study.updated',
      studyId: after.id,
      number: after.number,
      status: after.status,
      risk: after.risk,
    });
    return outcome;
  }

  /**
   * Лікар скасував підтвердження дослідження, у яке після підтвердження надійшли нові знімки: позначка знімається, а
   * якщо серед нових знімків краща проєкція — повторний аналіз (рецензія лишається чернеткою).
   */
  async reconsiderAfterUnconfirm(studyId: string): Promise<boolean> {
    const study = await this.prisma.study.findUnique({ where: { id: studyId }, include: { analysis: true } });
    if (!study || study.newImagesAfterReview === 0) return false;
    await this.prisma.study.update({
      where: { id: study.id },
      data: { newImagesAfterReview: 0, newImagesAfterReviewAt: null },
    });
    const a = study.analysis;
    const target = await this.orthanc.firstXrayInstance(study.orthancId);
    const better = Boolean(
      target &&
      a &&
      target.instanceId !== a.instanceOrthancId &&
      viewRank(target.viewPosition) < viewRank(a.viewPosition),
    );
    if (!better || study.status === 'reviewed') return false;
    await this.prisma.study.update({
      where: { id: study.id },
      data: { status: 'received', sortRank: 0, error: null },
    });
    await this.audit.record({
      action: 'study_reanalyzed',
      objectType: 'study',
      objectId: study.id,
      details: {
        number: study.number,
        reason: 'better_view',
        afterUnconfirm: true,
        from: a?.viewPosition ?? null,
        to: target?.viewPosition ?? null,
      },
    });
    await this.queue.enqueue(study.id, 'better_view');
    this.events.emit({
      type: 'study.updated',
      studyId: study.id,
      number: study.number,
      status: 'received',
      risk: study.risk,
    });
    return true;
  }

  /**
   * previousStudyId = найновіше раніше надійне дослідження того самого пацієнта з завершеним аналізом (правило —
   * dynamics/previous.ts). Перераховується для всіх досліджень пацієнта: знімок може прийти не в хронологічному
   * порядку, а придатність для порівняння з'являється лише після аналізу. Повертає кількість змінених зв'язків.
   */
  async relinkPrevious(patientId: string): Promise<number> {
    const studies = await this.prisma.study.findMany({
      where: { patientId },
      select: {
        id: true,
        number: true,
        studyDate: true,
        receivedAt: true,
        status: true,
        unreliable: true,
        analysisId: true,
        previousStudyId: true,
      },
    });
    const links = previousLinks(studies);
    let changed = 0;
    for (const s of studies) {
      const prev = links.get(s.id) ?? null;
      if (s.previousStudyId !== prev) {
        changed++;
        await this.prisma.study.update({ where: { id: s.id }, data: { previousStudyId: prev } });
      }
    }
    return changed;
  }

  /** Перерахувати зв'язки всіх пацієнтів (при старті api: старі зв'язки могли вказувати на ненадійний знімок). */
  async relinkAllPrevious(): Promise<number> {
    const patients = await this.prisma.patient.findMany({ select: { id: true } });
    let changed = 0;
    for (const p of patients) changed += await this.relinkPrevious(p.id);
    return changed;
  }
}
