import { viewInfo } from '../common/view';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { RISK_LABEL_UK } from '../analysis/risk';
import { AuditService } from '../audit/audit.service';
import { dicomLocalDateTime, newUid } from '../common/dicom';
import { studyLabel } from '../common/format';
import type { InputWarning, Prediction } from '../common/types';
import { levelOf } from '../common/levels';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { InferenceClient } from '../inference/inference.client';
import { OrthancClient } from '../orthanc/orthanc.client';
import { PrismaService } from '../prisma/prisma.service';
import type { ResultsJob } from './results.queue';

/** Ім'я модальності зовнішнього PACS в Orthanc. */
export const PACS_MODALITY = 'mediscan-pacs';
const NOT_FINDINGS = new Set(['No Finding', 'Support Devices']);
const LEVEL_UK: Record<string, string> = {
  likely: 'ймовірно',
  possible: 'можливо',
  unlikely: 'малоймовірно',
};

/** AE@host:port -> параметри модальності; null — не задано. */
export function parsePacsDestination(v: string): { aet: string; host: string; port: number } | null {
  const m = /^(.+)@([^@:]+):(\d{1,5})$/.exec(v.trim());
  if (!m) return null;
  return { aet: m[1], host: m[2], port: Number(m[3]) };
}

/** Стан для теплової карти: вибір лікаря або найімовірніший серед знахідок (без «Без патологій» і пристроїв). */
export function heatmapClassFor(preds: Prediction[], chosen: number | null | undefined): Prediction | null {
  if (chosen !== null && chosen !== undefined) {
    const p = preds.find((x) => x.id === chosen);
    if (p) return p;
  }
  const findings = preds.filter((p) => !NOT_FINDINGS.has(p.name_en));
  return [...(findings.length ? findings : preds)].sort((a, b) => b.probability - a.probability)[0] ?? null;
}

export interface ExportResult {
  version: number;
  srOrthancId: string | null;
  scOrthancId: string | null;
  forwarded: boolean;
}

/**
 * Результати в Orthanc / PACS: нова серія «MediScan AI» у тому самому дослідженні — DICOM SR (текст) і Secondary
 * Capture (знімок з тепловою картою). Кожне надсилання — нова версія (pacs_exports), старі не видаляються.
 * Рядок pacs_exports з UID серій створюється ДО відправки: прийом з /changes упізнає ці серії як власні.
 */
@Injectable()
export class PacsExportService {
  private readonly log = new Logger(PacsExportService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orthanc: OrthancClient,
    private readonly inference: InferenceClient,
    private readonly audit: AuditService,
  ) {}

  private dt(d: Date): string {
    return d.toLocaleString('uk-UA', {
      timeZone: this.config.HOSPITAL_TZ,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async export(job: ResultsJob): Promise<ExportResult | null> {
    const s = await this.prisma.study.findUnique({
      where: { id: job.studyId },
      include: {
        analysis: true,
        review: { include: { verdicts: true, confirmedBy: true } },
        pacsExports: { orderBy: { version: 'desc' } },
      },
    });
    const a = s?.analysis;
    if (!s || !a) {
      this.log.warn(`Результати для PACS: дослідження ${job.studyId} без аналізу — пропускаю`);
      return null;
    }
    if (job.kind === 'confirmed' && !s.review?.confirmedAt) {
      this.log.warn(`${studyLabel(s.number)}: підтвердження вже скасовано — версію «confirmed» не надсилаю`);
      return null;
    }
    const preds = (a.predictions as unknown as Prediction[])
      .slice()
      .sort((x, y) => y.probability - x.probability);
    const withSc = job.kind !== 'revoked';
    const heat = withSc
      ? heatmapClassFor(preds, job.kind === 'confirmed' ? s.review?.pacsHeatmapClass : null)
      : null;

    // повтор після помилки — та сама версія з тими самими UID
    const last = s.pacsExports[0];
    const retry =
      last && last.kind === job.kind && last.error !== null && !(last.orthancIds as string[]).length;
    const row = retry
      ? await this.prisma.pacsExport.update({ where: { id: last.id }, data: { error: null } })
      : await this.prisma.pacsExport.create({
          data: {
            studyId: s.id,
            version: (last?.version ?? 0) + 1,
            kind: job.kind,
            analysisId: a.id,
            heatmapClass: heat?.id ?? null,
            srSeriesUid: newUid(),
            srSopUid: newUid(),
            scSeriesUid: withSc ? newUid() : null,
            scSopUid: withSc ? newUid() : null,
          },
        });
    const previous = s.pacsExports.find((e) => e.id !== row.id && (e.orthancIds as string[]).length);
    try {
      const original = await this.orthanc.instanceFile(a.instanceOrthancId);
      const now = dicomLocalDateTime(new Date(), this.config.HOSPITAL_TZ);
      const common = {
        kind: job.kind,
        model_version: a.modelVersion,
        facility: this.config.FACILITY_NAME,
        date: now.date,
        time: now.time,
      };
      const triage =
        s.risk && a.triageScore !== null && a.triageThreshold !== null
          ? `${RISK_LABEL_UK[s.risk]} (бал ${a.triageScore.toFixed(2)}, поріг ${a.triageThreshold.toFixed(2)}` +
            `${a.triageTarget ? `, ціль чутливості ${a.triageTarget}` : ''})`
          : s.risk
            ? RISK_LABEL_UK[s.risk]
            : null;
      const sr = await this.inference.resultsSr(original, {
        ...common,
        series_uid: row.srSeriesUid,
        sop_uid: row.srSopUid,
        series_number: 9000 + row.version * 2,
        triage,
        view: viewInfo(s.viewPosition, a).labelLong,
        unreliable: a.unreliable,
        warnings: (a.inputWarnings as unknown as InputWarning[]).map((w) => w.message),
        predictions: preds.map((p) => ({
          id: p.id,
          name_uk: p.name_uk,
          name_en: p.name_en,
          level: levelOf(p),
          probability: p.probability,
        })),
        verdicts: (s.review?.verdicts ?? []).map((v) => ({
          class_id: v.classId,
          verdict: v.verdict,
          comment: v.comment,
        })),
        conclusion: job.kind === 'confirmed' ? s.review?.conclusion : null,
        confirmed_by: job.kind === 'confirmed' ? s.review?.confirmedBy?.login : null,
        revoked: job.revoked
          ? { by: job.revoked.by, at: this.dt(new Date(job.revoked.at)), reason: job.revoked.reason }
          : undefined,
        previous: previous ? [{ series_uid: previous.srSeriesUid, sop_uid: previous.srSopUid }] : [],
      });
      const ids: string[] = [];
      const srUp = await this.orthanc.uploadInstance(sr);
      ids.push(srUp.ID);
      let scId: string | null = null;
      if (withSc && heat && row.scSeriesUid && row.scSopUid) {
        const sc = await this.inference.resultsSc(original, {
          ...common,
          series_uid: row.scSeriesUid,
          sop_uid: row.scSopUid,
          series_number: 9000 + row.version * 2 - 1,
          disease_id: heat.id,
          heatmap_label: `${heat.name_uk} (${LEVEL_UK[levelOf(heat) ?? ''] ?? '—'}, ${Math.round(heat.probability * 100)}%)`,
        });
        scId = (await this.orthanc.uploadInstance(sc)).ID;
        ids.push(scId);
      }
      await this.prisma.pacsExport.update({
        where: { id: row.id },
        data: { orthancIds: ids },
      });
      const forwarded = await this.forward(row.id, ids);
      await this.audit.record({
        action: 'results_exported',
        objectType: 'study',
        objectId: s.id,
        details: {
          number: s.number,
          version: row.version,
          kind: job.kind,
          heatmapClass: heat?.name_en ?? null,
          sr: true,
          sc: Boolean(scId),
          forwarded,
        },
      });
      this.log.log(
        `${studyLabel(s.number)}: результати v${row.version} (${job.kind}) в Orthanc${forwarded ? ' і PACS' : ''}`,
      );
      return { version: row.version, srOrthancId: srUp.ID, scOrthancId: scId, forwarded };
    } catch (e) {
      await this.prisma.pacsExport.update({
        where: { id: row.id },
        data: { error: (e as Error).message.slice(0, 500) },
      });
      throw e;
    }
  }

  /** C-STORE у зовнішній PACS, якщо задано PACS_DESTINATION. Помилка пересилання не скасовує запис в Orthanc. */
  private async forward(exportId: string, ids: string[]): Promise<boolean> {
    const dest = parsePacsDestination(this.config.PACS_DESTINATION);
    if (!dest) return false;
    try {
      await this.orthanc.putModality(PACS_MODALITY, dest);
      await this.orthanc.storeToModality(PACS_MODALITY, ids);
      await this.prisma.pacsExport.update({ where: { id: exportId }, data: { forwardedAt: new Date() } });
      return true;
    } catch (e) {
      const msg = `Пересилання в PACS ${dest.aet}@${dest.host}:${dest.port} не вдалося: ${(e as Error).message}`;
      await this.prisma.pacsExport.update({ where: { id: exportId }, data: { error: msg.slice(0, 500) } });
      this.log.error(msg);
      return false;
    }
  }
}
