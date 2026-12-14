import { viewInfo } from '../common/view';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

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
import { patientCodeLabel, studyLabel } from '../common/format';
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
import { apiError } from '../common/api-error';
import { analysisError, formatUploadError, uploadError } from '../analysis/analysis-error';
import { warningReason, type WarningReason } from '../common/warnings';

export interface UploadedFileLike {
  buffer: Buffer;
  size: number;
}

export const KIND_LABEL: Record<FileKind, string> = { dicom: 'DICOM', jpeg: 'JPEG', png: 'PNG' };
export const MAX_FILES = 20;

export function normalizePatientCode(raw: string | undefined): string | null {
  const m = /^\s*(?:[ПпPp]\s*-?\s*)?№?\s*0*(\d{1,9})\s*$/.exec(raw ?? '');
  return m ? `П-${m[1].padStart(4, '0')}` : null;
}

function unreliableReason(warnings: InputWarning[]): WarningReason | null {
  const w = warnings.find((x) => x.severity === 'severe') ?? warnings[0];
  return w ? warningReason(w) : null;
}

interface Prepared {
  index: number;
  kind: FileKind;
  buffer: Buffer;
  meta?: DicomMeta;
  filePatient?: Patient | null;
  filePatientHash?: string;
  existingStudy?: (Study & { patient: Patient }) | null;
  error?: string;
}

type UploadRow = Upload & {
  patient: Patient;
  study: (Study & { analysis: Analysis | null }) | null;
};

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

  async patients(search: string): Promise<PatientOptionDto[]> {
    const digits = search.replace(/\D/g, '');
    const rows = await this.prisma.patient.findMany({
      where: digits ? { code: { contains: digits } } : {},
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { studies: { select: { receivedAt: true }, orderBy: { receivedAt: 'desc' } } },
    });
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

  private async prepare(index: number, file: UploadedFileLike): Promise<Prepared> {
    const kind = sniffKind(file.buffer);
    if (!kind) {
      return {
        index,
        kind: 'jpeg',
        buffer: file.buffer,
        error: formatUploadError(
          'UPLOAD_UNSUPPORTED_TYPE',
          'expected DICOM, JPEG or PNG (the content is checked, not the extension)',
        ),
      };
    }
    if (kind !== 'dicom') return { index, kind, buffer: file.buffer };
    let meta: DicomMeta;
    try {
      meta = await this.inference.dicomMeta(file.buffer);
    } catch (e) {
      if (e instanceof InferenceError && e.client) {
        return {
          index,
          kind,
          buffer: file.buffer,
          error: formatUploadError('UPLOAD_DICOM_REJECTED', e.message),
        };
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
    if (!files.length) throw new BadRequestException(apiError('UPLOAD_NO_FILES', 'Add at least one file'));
    if (files.length > MAX_FILES)
      throw new BadRequestException(
        apiError('UPLOAD_TOO_MANY_FILES', `At most ${MAX_FILES} files at once`, { max: MAX_FILES }),
      );
    let selected: Patient | null = null;
    if (form.patientCode) {
      const code = normalizePatientCode(form.patientCode);
      if (!code) {
        throw new BadRequestException(
          apiError('UPLOAD_BAD_PATIENT_CODE', 'Patient number looks like P-0042'),
        );
      }
      selected = await this.prisma.patient.findUnique({ where: { code } });
      if (!selected)
        throw new NotFoundException(
          apiError(
            'UPLOAD_PATIENT_NOT_FOUND',
            `Patient ${code} is not in the system. Leave the field empty for a new patient.`,
            { code },
          ),
        );
    }
    const prepared: Prepared[] = [];
    for (const [i, f] of files.entries()) prepared.push(await this.prepare(i, f));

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
        message: `${conflicts.length} DICOM file(s) belong to a patient other than ${patientCodeLabel(selected!.code, 'en')}. Choose where to add the image.`,
        params: { count: conflicts.length, selected: selected!.code },
        selectedCode: selected!.code,
        conflicts: conflicts.map((c) => ({
          index: c.index,
          filePatientCode: c.filePatient?.code ?? null,
          canUseSelected: !c.existingStudy,
        })),
      });
    }

    const device = form.device ?? 'desktop';
    const results: UploadItemResultDto[] = [];
    let newPatient: Patient | null = null;
    for (const p of prepared) {
      if (p.error) {
        results.push({ index: p.index, ok: false, upload: null, error: uploadError(p.error) });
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
          patient = selected ?? newPatient ?? (newPatient = await this.newManualPatient());
        }
        const upload = await this.store(p, patient, form, device, me);
        results.push({ index: p.index, ok: true, upload: await this.dto(upload.id, me), error: null });
      } catch (e) {
        const msg =
          e instanceof InferenceError && e.client
            ? formatUploadError('UPLOAD_FILE_REJECTED', e.message)
            : formatUploadError('UPLOAD_STORE_FAILED', (e as Error).message);
        this.log.warn(`Завантаження файлу ${p.index + 1}: ${msg}`);
        results.push({ index: p.index, ok: false, upload: null, error: uploadError(msg) });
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
        patient: selected?.code ?? newPatient?.code ?? null,
        newPatient: !selected && Boolean(newPatient),
        patientChoice: form.patientChoice ?? null,
        uploads: results.filter((r) => r.ok).map((r) => r.upload!.id),
      },
      ip,
    });
    return { items: results };
  }

  private async newManualPatient(): Promise<Patient> {
    const opaqueId = newOpaqueId();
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
        lang: this.config.RESULTS_LANG,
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
        data: { error: formatUploadError('UPLOAD_ORTHANC_FAILED', (e as Error).message) },
      });
      throw e;
    }
    if (p.kind !== 'dicom' && !p.existingStudy) {
      const study = await this.ingest.onSingleImageUploaded(orthancStudy);
      if (study) await this.ingest.linkUploads(study);
    } else {
      const study = await this.prisma.study.findUnique({ where: { studyInstanceUid: uids.study } });
      if (study) await this.ingest.linkUploads(study);
    }
    return this.prisma.upload.findUniqueOrThrow({ where: { id: row.id } });
  }

  private async row(id: string, me: Session): Promise<UploadRow> {
    const u = await this.prisma.upload.findUnique({
      where: { id },
      include: { patient: true, study: { include: { analysis: true } } },
    });
    if (!u || (u.userId !== me.userId && !hasRole(me.roles, 'doctor'))) {
      throw new NotFoundException(apiError('UPLOAD_NOT_FOUND', 'Upload not found'));
    }
    return u;
  }

  toDto(u: UploadRow, withResults: boolean): UploadDto {
    const s = u.study;
    const warnings = ((s?.analysis?.inputWarnings ?? []) as unknown as InputWarning[]).map(warningReason);
    let stage: string;
    let stageReason: WarningReason | null = null;
    if (u.error) {
      stage = 'error';
    } else if (!s) {
      stage = 'uploaded';
    } else if (s.status === 'received' || s.status === 'analyzing') {
      stage = 'analyzing';
    } else if (s.status === 'failed') {
      stage = 'failed';
    } else if (s.unreliable) {
      stage = 'unreliable';
      stageReason = unreliableReason(warnings);
    } else if (s.status === 'reviewed') {
      stage = 'reviewed';
    } else {
      stage = 'done';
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
      stageReason,
      warnings,
      risk: withResults ? (s?.risk ?? null) : null,
      viewPosition: u.viewPosition,
      viewCode: viewInfo(u.viewPosition ?? s?.viewPosition, s?.analysis ?? null).code,
      error: u.error ? uploadError(u.error) : s?.status === 'failed' ? analysisError(s.error) : null,
    };
  }

  async dto(id: string, me: Session): Promise<UploadDto> {
    return this.toDto(await this.row(id, me), hasRole(me.roles, 'doctor'));
  }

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

  async image(id: string, me: Session): Promise<CachedImage> {
    const u = await this.row(id, me);
    if (!u.orthancInstanceId)
      throw new NotFoundException(apiError('UPLOAD_IMAGE_NOT_STORED', 'The image is not stored yet'));
    const inst = u.orthancInstanceId;
    return this.cache.getOrCreate(`${inst}:render`, async () =>
      this.inference.render(await this.orthanc.instanceFile(inst)),
    );
  }
}
