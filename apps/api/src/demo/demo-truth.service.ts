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
  latestPerFile,
  sortingTable,
  parseTruthFile,
  type TruthCounts,
  type TruthRecord,
  type TruthRow,
} from './nih-truth';

export interface DemoTruthDto {
  file: string;
  labels: string[];
  unmapped: string[];
  rows: TruthRow[];
  counts: TruthCounts;
}

@Injectable()
export class DemoTruthService {
  private cache: { mtimeMs: number; size: number; map: Map<string, TruthRecord> } | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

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

  forCard(studyInstanceUid: string, predictions: Prediction[] | null): DemoTruthDto | null {
    if (!this.config.DEMO_SHOW_TRUTH || !predictions?.length) return null;
    const r = this.records()?.get(studyInstanceUid);
    if (!r) return null;
    return { file: r.file, labels: r.labels, ...compareWithTruth(r.labels, predictions) };
  }

  async check() {
    const recs = this.records();
    if (!recs) {
      return {
        available: false,
        file: this.config.DEMO_TRUTH_FILE,
        studies: [],
        total: emptyCounts(),
        totalLikely: emptyCounts(),
        sorting: sortingTable([]),
        uniqueImages: 0,
        studiesTotal: 0,
        skipped: 0,
      };
    }
    const found = await this.prisma.study.findMany({
      where: { studyInstanceUid: { in: [...recs.keys()] } },
      orderBy: { number: 'asc' },
      select: {
        number: true,
        status: true,
        risk: true,
        unreliable: true,
        studyInstanceUid: true,
        analysis: { select: { predictions: true } },
      },
    });
    const withFile = found.map((s) => ({ ...s, file: recs.get(s.studyInstanceUid)!.file }));
    const unique = latestPerFile(withFile);
    let total = emptyCounts();
    let totalLikely = emptyCounts();
    let skipped = 0;
    const rows = [];
    const sortingRows: { labels: string[]; risk: string | null }[] = [];
    for (const s of unique) {
      const r = recs.get(s.studyInstanceUid)!;
      const preds = (s.analysis?.predictions ?? null) as unknown as Prediction[] | null;
      const base = {
        numberLabel: studyLabel(s.number),
        status: s.status,
        risk: s.risk,
        unreliable: s.unreliable,
        file: r.file,
        labels: r.labels,
        duplicates: withFile.filter((x) => x.file === r.file).length - 1,
      };
      if (!preds?.length) {
        skipped++;
        rows.push({ ...base, analyzed: false });
        continue;
      }
      const cmp = compareWithTruth(r.labels, preds);
      total = addCounts(total, cmp.counts);
      totalLikely = addCounts(totalLikely, cmp.countsLikely);
      sortingRows.push({ labels: r.labels, risk: s.unreliable ? null : s.risk });
      rows.push({ ...base, analyzed: true, ...cmp });
    }
    return {
      available: true,
      file: this.config.DEMO_TRUTH_FILE,
      records: recs.size,
      uniqueImages: unique.length,
      studiesTotal: found.length,
      studies: rows,
      total,
      totalLikely,
      sorting: sortingTable(sortingRows),
      skipped,
    };
  }
}
