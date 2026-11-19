import { viewInfo } from '../common/view';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { RISK_LABEL_UK } from '../analysis/risk';
import { AuditService } from '../audit/audit.service';
import { hasRole } from '../auth/roles';
import type { Session } from '../auth/session.store';
import {
  dicomLocalDateTime,
  type FileKind,
  newOpaqueId,
  newUid,
  OPAQUE_PID_PREFIX,
  OPAQUE_PID_RE,
  sniffKind,
} from '../common/dicom';
import { studyLabel } from '../common/format';
import type { InputWarning } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Analysis, Patient, Study, Upload } from '../generated/prisma/client';
import { type DicomMeta, InferenceClient, InferenceError } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { patientIdHash } from '../patients/pseudonym';
import { PrismaService } from '../prisma/prisma.service';
import { type CachedImage, ImageCache } from '../studies/image-cache';
import { IngestService } from '../studies/ingest.service';
import type {
  PatientOptionDto,
  UploadConfigDto,
  UploadDto,
  UploadFormDto,
  UploadItemResultDto,
} from './upload.dto';

/** Файл з multipart (multer, у пам'яті). Ім'я файлу ніде не зберігається: може містити дані пацієнта. */
export interface UploadedFileLike {
  buffer: Buffer;
  size: number;
}

export const KIND_LABEL: Record<FileKind, string> = { dicom: 'DICOM', jpeg: 'JPEG', png: 'PNG' };
export const MAX_FILES = 20;

/** «П-0187», «п0187», «187», «P-187» -> «П-0187»; null — не номер. */
export function normalizePatientCode(raw: string | undefined): string | null {
  const m = /^\s*(?:[ПпPp]\s*-?\s*)?№?\s*0*(\d{1,9})\s*$/.exec(raw ?? '');
  return m ? `П-${m[1].padStart(4, '0')}` : null;
}

/** Причина ненадійності для статусу: перше серйозне попередження, з малої літери, без крапки. */
function unreliableReason(warnings: InputWarning[]): string {
  const w = warnings.find((x) => x.severity === 'severe') ?? warnings[0];
  if (!w) return 'потрібен повторний знімок';
  const t = w.message.trim().replace(/[.\s]+$/, '');
  return t.charAt(0).toLocaleLowerCase('uk-UA') + t.slice(1);
}

interface Prepared {
  index: number;
  kind: FileKind;
  buffer: Buffer;
  meta?: DicomMeta;
  /** DICOM: пацієнт за файлом (існуючий або null — новий), існуюче дослідження з тим самим UID. */
  filePatient?: Patient | null;
  filePatientHash?: string;
  existingStudy?: (Study & { patient: Patient }) | null;
  error?: string;
}

type UploadRow = Upload & {
  patient: Patient;
  study: (Study & { analysis: Analysis | null }) | null;
};

/**
 * Ручне завантаження: файл -> (JPEG / PNG загортається в DICOM Secondary Capture) -> Orthanc REST POST /instances ->
 * далі той самий конвеєр, що й для апарата (/changes -> черга -> аналіз). Рядок uploads створюється ДО відправки в
 * Orthanc, тож прийом бере з нього пацієнта і джерело manual (без гонок).
 */
@Injectable()
export class UploadsService {
  private readonly log = new Logger(UploadsService.name);
  private readonly cache: ImageCache;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly inference: InferenceClient,
    private readonly ingest: IngestService,
    private readonly audit: AuditService,
  ) {
    this.cache = new ImageCache(Math.min(64, config.IMAGE_CACHE_MB) * 1024 * 1024);
  }

  config_(): UploadConfigDto {
    const pub = new URL(this.config.PUBLIC_URL);
    const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(pub.hostname);
    return {
      mobileUrl: new URL('/m', pub).toString(),
      mobileReachable: !local,
      https: pub.protocol === 'https:',
      maxUploadMb: this.config.MAX_UPLOAD_MB,
      resultsToPacs: this.config.RESULTS_TO_PACS,
    };
  }

  // ------------------------------------------------------------------ пацієнти (автодоповнення)
  async patients(search: string): Promise<PatientOptionDto[]> {
    const digits = search.replace(/\D/g, '');
    const rows = await this.prisma.patient.findMany({
      where: digits ? { code: { contains: digits } } : {},
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { studies: { select: { receivedAt: true }, orderBy: { receivedAt: 'desc' } } },
    });
    // «0187» шукає з початку номера: П-0187, П-1870…; спершу точний збіг
    const exact = normalizePatientCode(search);
    return rows
      .filter(
        (p) =>
          !digits ||
          p.code.slice(2).replace(/^0+/, '').startsWith(digits.replace(/^0+/, '')) ||
          p.code === exact,
      )
      .sort((a, b) => Number(b.code === exact) - Number(a.code === exact))
      .map((p) => ({
        code: p.code,
        studies: p.studies.length,
        lastStudyAt: p.studies[0]?.receivedAt ?? null,
      }));
  }

  // ------------------------------------------------------------------ завантаження
  private async prepare(index: number, file: UploadedFileLike): Promise<Prepared> {
    const kind = sniffKind(file.buffer);
    if (!kind) {
      return {
        index,
        kind: 'jpeg',
        buffer: file.buffer,
        error:
          'Непідтримуваний тип файлу: очікується DICOM, JPEG або PNG (перевіряється вміст, а не розширення)',
      };
    }
    if (kind !== 'dicom') return { index, kind, buffer: file.buffer };
    let meta: DicomMeta;
    try {
      meta = await this.inference.dicomMeta(file.buffer);
    } catch (e) {
      if (e instanceof InferenceError && e.client) {
        return { index, kind, buffer: file.buffer, error: `DICOM не прийнято: ${e.message}` };
      }
      throw e;
    }
    const existingStudy = await this.prisma.study.findUnique({
      where: { studyInstanceUid: meta.study_uid },
      include: { patient: true },
    });
    let filePatient: Patient | null = existingStudy?.patient ?? null;
    let filePatientHash: string | undefined;
    if (!filePatient) {
      const opaque = OPAQUE_PID_RE.exec(meta.patient_id);
      if (opaque) filePatient = await this.prisma.patient.findUnique({ where: { opaqueId: opaque[1] } });
      if (!filePatient) {
        filePatientHash = patientIdHash(this.config.PATIENT_ID_SECRET, meta.patient_id, meta.study_uid);
        filePatient = await this.prisma.patient.findUnique({ where: { idHash: filePatientHash } });
      }
    }
    return { index, kind, buffer: file.buffer, meta, filePatient, filePatientHash, existingStudy };
  }

  async upload(
    files: UploadedFileLike[],
    form: UploadFormDto,
    me: Session,
    ip: string | null,
  ): Promise<{ items: UploadItemResultDto[] }> {
    if (!files.length) throw new BadRequestException('Додайте хоча б один файл');
    if (files.length > MAX_FILES) throw new BadRequestException(`Не більше ${MAX_FILES} файлів за раз`);
    let selected: Patient | null = null;
    if (form.patientCode) {
      const code = normalizePatientCode(form.patientCode);
      if (!code) throw new BadRequestException('Номер пацієнта має вигляд П-0042');
      selected = await this.prisma.patient.findUnique({ where: { code } });
      if (!selected)
        throw new NotFoundException(
          `Пацієнта ${code} у системі немає. Залиште поле порожнім для нового пацієнта.`,
        );
    }
    const prepared: Prepared[] = [];
    for (const [i, f] of files.entries()) prepared.push(await this.prepare(i, f));

    // DICOM, де пацієнт у файлі інший, ніж вибраний у формі: без мовчазного злиття — спершу питаємо
    const conflicts = prepared.filter(
      (p) =>
        p.kind === 'dicom' && !p.error && selected && p.meta?.patient_id && p.filePatient?.id !== selected.id,
    );
    const noPatientInFile = prepared.filter(
      (p) =>
        p.kind === 'dicom' &&
        !p.error &&
        selected &&
        !p.meta?.patient_id &&
        p.existingStudy &&
        p.existingStudy.patientId !== selected.id,
    );
    conflicts.push(...noPatientInFile);
    if (conflicts.length && !form.patientChoice) {
      throw new ConflictException({
        code: 'PATIENT_CONFLICT',
        message:
          `У ${conflicts.length === 1 ? 'файлі' : `${conflicts.length} файлах`} DICOM інший пацієнт, ніж ${selected!.code}. ` +
          'Оберіть, до кого додати знімок.',
        selectedCode: selected!.code,
        conflicts: conflicts.map((c) => ({
          index: c.index,
          filePatientCode: c.filePatient?.code ?? null,
          // знімок, що вже є в системі, лишається в дослідженні свого пацієнта
          canUseSelected: !c.existingStudy,
        })),
      });
    }

    const device = form.device ?? 'desktop';
    const results: UploadItemResultDto[] = [];
    let newPatient: Patient | null = null;
    for (const p of prepared) {
      if (p.error) {
        results.push({ index: p.index, ok: false, upload: null, error: p.error });
        continue;
      }
      try {
        let patient: Patient;
        if (p.kind === 'dicom') {
          const conflict = conflicts.includes(p);
          if (p.existingStudy) patient = p.existingStudy.patient;
          else if (conflict && form.patientChoice === 'selected') patient = selected!;
          else if (selected && !conflict) patient = selected;
          else if (p.filePatient) patient = p.filePatient;
          else {
            const idHash = p.filePatientHash!;
            patient = await this.prisma.patient.upsert({ where: { idHash }, create: { idHash }, update: {} });
          }
        } else {
          // JPEG / PNG: вибраний пацієнт або один новий на весь запит (кілька фото одного пацієнта)
          patient = selected ?? newPatient ?? (newPatient = await this.newManualPatient());
        }
        const upload = await this.store(p, patient, form, device, me);
        results.push({ index: p.index, ok: true, upload: await this.dto(upload.id, me), error: null });
      } catch (e) {
        const msg =
          e instanceof InferenceError && e.client
            ? `Файл не прийнято: ${e.message}`
            : `Не вдалося зберегти знімок: ${(e as Error).message}`;
        this.log.warn(`Завантаження файлу ${p.index + 1}: ${msg}`);
        results.push({ index: p.index, ok: false, upload: null, error: msg });
      }
    }

    const kinds = { dicom: 0, jpeg: 0, png: 0 };
    for (const p of prepared) if (!p.error) kinds[p.kind]++;
    const stored = results.filter((r) => r.ok).length;
    await this.audit.record({
      action: 'study_uploaded',
      user: { id: me.userId, login: me.login },
      details: {
        files: files.length,
        stored,
        rejected: files.length - stored,
        kinds,
        device,
        patient: selected?.code ?? (newPatient ? `${newPatient.code} (новий)` : null),
        patientChoice: form.patientChoice ?? null,
        uploads: results.filter((r) => r.ok).map((r) => r.upload!.id),
      },
      ip,
    });
    return { items: results };
  }

  private async newManualPatient(): Promise<Patient> {
    const opaqueId = newOpaqueId();
    // idHash — від непрозорого PatientID: той самий, що отримав би прийом з цього DICOM без рядка uploads
    const idHash = patientIdHash(this.config.PATIENT_ID_SECRET, `${OPAQUE_PID_PREFIX}${opaqueId}`, '');
    return this.prisma.patient.create({ data: { idHash, opaqueId } });
  }

  private async opaquePatientId(patient: Patient): Promise<string> {
    if (patient.opaqueId) return `${OPAQUE_PID_PREFIX}${patient.opaqueId}`;
    const opaqueId = newOpaqueId();
    const res = await this.prisma.patient.updateMany({
      where: { id: patient.id, opaqueId: null },
      data: { opaqueId },
    });
    if (res.count) return `${OPAQUE_PID_PREFIX}${opaqueId}`;
    const again = await this.prisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
    return `${OPAQUE_PID_PREFIX}${again.opaqueId}`;
  }

  /** Рядок uploads («очікуване завантаження») -> Orthanc -> зв'язок з дослідженням, якщо прийом уже встиг. */
  private async store(
    p: Prepared,
    patient: Patient,
    form: UploadFormDto,
    device: 'desktop' | 'mobile',
    me: Session,
  ): Promise<Upload> {
    let dicom: Buffer;
    let uids: { study: string; sop: string };
    let view: string | null;
    if (p.kind === 'dicom') {
      dicom = p.buffer;
      uids = { study: p.meta!.study_uid, sop: p.meta!.sop_uid };
      view = p.meta!.view_position;
    } else {
      uids = { study: newUid(), sop: newUid() };
      view = form.view && form.view !== 'auto' ? form.view : null;
      const now = dicomLocalDateTime(new Date(), this.config.HOSPITAL_TZ);
      dicom = await this.inference.wrapImage(p.buffer, p.kind, {
        study_uid: uids.study,
        series_uid: newUid(),
        sop_uid: uids.sop,
        patient_id: await this.opaquePatientId(patient),
        view_position: (view ?? '') as '' | 'PA' | 'AP',
        date: now.date,
        time: now.time,
        tz_offset: now.offset,
        device,
      });
    }
    const row = await this.prisma.upload.create({
      data: {
        userId: me.userId,
        kind: p.kind,
        device,
        sizeBytes: p.buffer.length,
        patientId: patient.id,
        studyInstanceUid: uids.study,
        sopInstanceUid: uids.sop,
        viewPosition: view,
        studyId: p.existingStudy?.id ?? null,
      },
    });
    let orthancStudy: string;
    try {
      const res = await this.orthanc.uploadInstance(dicom);
      orthancStudy = res.ParentStudy;
      await this.prisma.upload.update({ where: { id: row.id }, data: { orthancInstanceId: res.ID } });
    } catch (e) {
      await this.prisma.upload.update({
        where: { id: row.id },
        data: { error: 'Не вдалося передати знімок в Orthanc' },
      });
      throw e;
    }
    if (p.kind !== 'dicom' && !p.existingStudy) {
      // JPEG / PNG — нове дослідження з одного знімка: аналіз одразу (без очікування StableStudy) і першим у черзі
      const study = await this.ingest.onSingleImageUploaded(orthancStudy);
      if (study) await this.ingest.linkUploads(study);
    } else {
      // DICOM може бути частиною дослідження з кількох файлів — чекаємо StableStudy (у черзі — теж з пріоритетом)
      const study = await this.prisma.study.findUnique({ where: { studyInstanceUid: uids.study } });
      if (study) await this.ingest.linkUploads(study);
    }
    return this.prisma.upload.findUniqueOrThrow({ where: { id: row.id } });
  }

  // ------------------------------------------------------------------ список і перегляд
  private async row(id: string, me: Session): Promise<UploadRow> {
    const u = await this.prisma.upload.findUnique({
      where: { id },
      include: { patient: true, study: { include: { analysis: true } } },
    });
    // чужі завантаження для лаборанта не існують (404, а не 403: не розкриваємо, що такий запис є)
    if (!u || (u.userId !== me.userId && !hasRole(me.roles, 'doctor'))) {
      throw new NotFoundException('Завантаження не знайдено');
    }
    return u;
  }

  toDto(u: UploadRow, withResults: boolean): UploadDto {
    const s = u.study;
    const warnings = ((s?.analysis?.inputWarnings ?? []) as unknown as InputWarning[]).map((w) => ({
      code: w.code,
      severity: w.severity,
      message: w.message,
    }));
    let stage: string;
    let stageLabel: string;
    let stageReason: string | null = null;
    if (u.error) {
      stage = 'error';
      stageLabel = `Помилка: ${u.error}`;
      stageReason = u.error;
    } else if (!s) {
      stage = 'uploaded';
      stageLabel = 'Завантажено';
    } else if (s.status === 'received' || s.status === 'analyzing') {
      stage = 'analyzing';
      stageLabel = 'Аналіз…';
    } else if (s.status === 'failed') {
      stage = 'failed';
      stageLabel = 'Помилка аналізу';
    } else if (s.unreliable) {
      stage = 'unreliable';
      stageReason = unreliableReason(warnings);
      stageLabel = `Ненадійний: ${stageReason}`;
    } else if (s.status === 'reviewed') {
      stage = 'reviewed';
      stageLabel = 'Переглянуто лікарем';
    } else {
      stage = 'done';
      stageLabel =
        withResults && s.risk ? `Готово · ${RISK_LABEL_UK[s.risk].toLocaleLowerCase('uk-UA')}` : 'Готово';
    }
    return {
      id: u.id,
      createdAt: u.createdAt,
      kind: u.kind,
      kindLabel: KIND_LABEL[u.kind],
      device: u.device,
      sizeBytes: u.sizeBytes,
      patientCode: u.patient.code,
      studyId: s?.id ?? null,
      numberLabel: s ? studyLabel(s.number) : null,
      stage,
      stageLabel,
      stageReason,
      warnings,
      risk: withResults ? (s?.risk ?? null) : null,
      riskLabel: withResults && s?.risk ? RISK_LABEL_UK[s.risk] : null,
      viewPosition: u.viewPosition,
      viewLabel: viewInfo(u.viewPosition ?? s?.viewPosition, s?.analysis ?? null).label,
      error: s?.status === 'failed' ? s.error : u.error,
    };
  }

  async dto(id: string, me: Session): Promise<UploadDto> {
    return this.toDto(await this.row(id, me), hasRole(me.roles, 'doctor'));
  }

  /** Мої завантаження (новіші спершу). */
  async mine(me: Session, q: { device?: 'desktop' | 'mobile'; limit: number }): Promise<UploadDto[]> {
    const rows = await this.prisma.upload.findMany({
      where: { userId: me.userId, ...(q.device ? { device: q.device } : {}) },
      include: { patient: true, study: { include: { analysis: true } } },
      orderBy: { createdAt: 'desc' },
      take: q.limit,
    });
    const doctor = hasRole(me.roles, 'doctor');
    return rows.map((r) => this.toDto(r, doctor));
  }

  /** PNG саме завантаженого знімка (як бачить модель) — без результатів моделі й теплової карти. */
  async image(id: string, me: Session): Promise<CachedImage> {
    const u = await this.row(id, me);
    if (!u.orthancInstanceId) throw new NotFoundException('Знімок ще не збережено');
    const inst = u.orthancInstanceId;
    return this.cache.getOrCreate(`${inst}:render`, async () =>
      this.inference.render(await this.orthanc.instanceFile(inst)),
    );
  }
}
