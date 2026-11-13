import { statSync, readFileSync } from 'node:fs';

import { Inject, Injectable } from '@nestjs/common';

import { studyLabel } from '../common/format';
import type { Prediction } from '../common/types';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';
import {
  addCounts,
  compareWithTruth,
  emptyCounts,
  parseTruthFile,
  type TruthCounts,
  type TruthRecord,
  type TruthRow,
} from './nih-truth';

export interface DemoTruthDto {
  file: string;
  labels: string[];
  /** мітки NIH, яких немає серед 14 станів моделі (напр. Infiltration) */
  unmapped: string[];
  rows: TruthRow[];
  counts: TruthCounts;
}

/**
 * Мітки NIH для демо: файл відповідності StudyInstanceUID -> знімок NIH, який пише симулятор (DEMO_TRUTH_FILE,
 * поза git; у docker compose — тека demo-truth/ лише для читання). Даних пацієнтів у файлі немає: ім'я файлу NIH і
 * його мітки. Файл перечитується, коли змінюється.
 */
@Injectable()
export class DemoTruthService {
  private cache: { mtimeMs: number; size: number; map: Map<string, TruthRecord> } | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  /** Записи файлу; null — файлу немає. */
  records(): Map<string, TruthRecord> | null {
    let st;
    try {
      st = statSync(this.config.DEMO_TRUTH_FILE);
    } catch {
      this.cache = null;
      return null;
    }
    if (!this.cache || this.cache.mtimeMs !== st.mtimeMs || this.cache.size !== st.size) {
      this.cache = {
        mtimeMs: st.mtimeMs,
        size: st.size,
        map: parseTruthFile(readFileSync(this.config.DEMO_TRUTH_FILE, 'utf8')),
      };
    }
    return this.cache.map;
  }

  /** Для картки лікаря: лише з DEMO_SHOW_TRUTH=true і лише для знімків із файлу. */
  forCard(studyInstanceUid: string, predictions: Prediction[] | null): DemoTruthDto | null {
    if (!this.config.DEMO_SHOW_TRUTH || !predictions?.length) return null;
    const r = this.records()?.get(studyInstanceUid);
    if (!r) return null;
    return { file: r.file, labels: r.labels, ...compareWithTruth(r.labels, predictions) };
  }

  /** `pnpm demo:check`: кожне дослідження з файлу проти рівнів моделі + підсумок. */
  async check() {
    const recs = this.records();
    if (!recs) {
      return {
        available: false,
        file: this.config.DEMO_TRUTH_FILE,
        studies: [],
        total: emptyCounts(),
        skipped: 0,
      };
    }
    const studies = await this.prisma.study.findMany({
      where: { studyInstanceUid: { in: [...recs.keys()] } },
      orderBy: { number: 'asc' },
      select: {
        number: true,
        status: true,
        risk: true,
        studyInstanceUid: true,
        analysis: { select: { predictions: true } },
      },
    });
    let total = emptyCounts();
    let skipped = 0;
    const rows = [];
    for (const s of studies) {
      const r = recs.get(s.studyInstanceUid)!;
      const preds = (s.analysis?.predictions ?? null) as unknown as Prediction[] | null;
      if (!preds?.length) {
        skipped++;
        rows.push({
          numberLabel: studyLabel(s.number),
          status: s.status,
          risk: s.risk,
          file: r.file,
          labels: r.labels,
          analyzed: false,
        });
        continue;
      }
      const cmp = compareWithTruth(r.labels, preds);
      total = addCounts(total, cmp.counts);
      rows.push({
        numberLabel: studyLabel(s.number),
        status: s.status,
        risk: s.risk,
        file: r.file,
        labels: r.labels,
        analyzed: true,
        ...cmp,
      });
    }
    return {
      available: true,
      file: this.config.DEMO_TRUTH_FILE,
      records: recs.size,
      studies: rows,
      total,
      skipped,
    };
  }
}
