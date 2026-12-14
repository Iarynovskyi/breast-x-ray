import { Inject, Injectable } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../config/config';
import { classAccuracy, type ClassAccuracy } from '../common/model-quality';
import type { InputWarning, Prediction, RemovedSentence, Triage } from '../common/types';

export interface AnalyzeDicomResponse {
  status: string;
  global_report: string;
  predictions: Prediction[];
  removed_sentences: RemovedSentence[];
  input_warnings: InputWarning[];
  ood_score: number | null;
  unreliable: boolean;
  triage: Triage | null;
  image: { width: number; height: number };
  dicom: Record<string, unknown>;
  threshold_method?: string;
}

export interface DicomMeta {
  study_uid: string;
  series_uid: string;
  sop_uid: string;
  sop_class_uid: string;
  modality: string;
  view_position: string | null;
  patient_id: string;
  manufacturer: string;
  series_description: string;
}

export interface WrapMeta {
  study_uid: string;
  series_uid: string;
  sop_uid: string;
  patient_id: string;
  view_position: '' | 'PA' | 'AP';
  lang?: 'en' | 'uk';
  date: string;
  time: string;
  tz_offset: string;
  device: 'desktop' | 'mobile';
}

export interface InferenceHealth {
  status?: string;
  version?: string;
  device?: string;
  threshold_method?: string;
  triage_target?: number | null;
  threshold_methods?: string[];
  triage_points?: Record<string, { sensitivity?: number; specificity?: number; deferred_share?: number }>;
  triage_points_test?: Record<
    string,
    { sensitivity?: number; specificity?: number; deferred_share?: number; missed_abnormal?: number }
  >;
  triage_points_test_by_labels?: Record<
    string,
    Record<string, { sensitivity?: number; deferred_share?: number }>
  >;
  xray_gate?: {
    threshold: number;
    soft_threshold: number | null;
    input_size: number;
    arch?: string | null;
  } | null;
  nlp_loaded?: boolean;
  input_guard_version?: number;
  model_card?: { classifier?: { run?: string; weights_md5?: string } } & Record<string, unknown>;
  thresholds?: Record<string, Record<string, number>>;
  class_stats?: Record<string, { prevalence: number; source?: string }> | null;
}

export interface ModelInfo {
  modelVersion: string;
  inferenceVersion: string;
  thresholdMethod: string;
  triageTarget: number | null;
  inputGuardVersion: number;
  accuracy: Record<string, ClassAccuracy> | null;
  thresholds: Record<string, Record<string, number>> | null;
  classStats: Record<string, { prevalence: number; source?: string }> | null;
}

export class InferenceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly client = false,
  ) {
    super(message);
    this.name = 'InferenceError';
  }
}

@Injectable()
export class InferenceClient {
  private readonly base: string;
  private readonly timeoutMs: number;
  private info: { value: ModelInfo; at: number } | null = null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.base = config.INFERENCE_URL.replace(/\/+$/, '');
    this.timeoutMs = config.INFERENCE_TIMEOUT_MS;
  }

  private async post(
    path: string,
    dicom: Buffer,
    fields: Record<string, string> = {},
    file: { type: string; name: string } = { type: 'application/dicom', name: 'image.dcm' },
  ): Promise<Response> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(dicom)], { type: file.type }), file.name);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new InferenceError(`Model service unavailable: ${(e as Error).message}`);
    }
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { detail?: unknown };
        if (typeof body.detail === 'string') detail = body.detail;
      } catch {}
      throw new InferenceError(detail, res.status, res.status >= 400 && res.status < 500);
    }
    return res;
  }

  async analyzeDicom(dicom: Buffer, opts: Record<string, string> = {}): Promise<AnalyzeDicomResponse> {
    return (await (await this.post('/v1/analyze-dicom', dicom, opts)).json()) as AnalyzeDicomResponse;
  }

  async render(dicom: Buffer): Promise<Buffer> {
    return Buffer.from(await (await this.post('/v1/render', dicom)).arrayBuffer());
  }

  async heatmapMask(dicom: Buffer, diseaseId: number): Promise<Buffer> {
    const res = await this.post('/v1/heatmap-dicom', dicom, {
      disease_id: String(diseaseId),
      format: 'mask',
    });
    return Buffer.from(await res.arrayBuffer());
  }

  async dicomMeta(dicom: Buffer): Promise<DicomMeta> {
    return (await (await this.post('/v1/dicom-meta', dicom)).json()) as DicomMeta;
  }

  async wrapImage(image: Buffer, kind: 'jpeg' | 'png', meta: WrapMeta): Promise<Buffer> {
    const file =
      kind === 'png' ? { type: 'image/png', name: 'image.png' } : { type: 'image/jpeg', name: 'image.jpg' };
    const res = await this.post('/v1/wrap-image', image, { meta: JSON.stringify(meta) }, file);
    return Buffer.from(await res.arrayBuffer());
  }

  async resultsSr(original: Buffer, payload: Record<string, unknown>): Promise<Buffer> {
    const res = await this.post('/v1/dicom-sr', original, { payload: JSON.stringify(payload) });
    return Buffer.from(await res.arrayBuffer());
  }

  async resultsSc(original: Buffer, payload: Record<string, unknown>): Promise<Buffer> {
    const res = await this.post('/v1/dicom-sc', original, { payload: JSON.stringify(payload) });
    return Buffer.from(await res.arrayBuffer());
  }

  async health(): Promise<InferenceHealth> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/v1/health`, { signal: AbortSignal.timeout(5000) });
    } catch (e) {
      throw new InferenceError(`Model service unavailable: ${(e as Error).message}`);
    }
    if (!res.ok) throw new InferenceError(`HTTP ${res.status}`, res.status);
    return (await res.json()) as InferenceHealth;
  }

  async alive(): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/v1/health`, { signal: AbortSignal.timeout(3000) });
    } catch (e) {
      this.info = null;
      throw new InferenceError(`Model service unavailable: ${(e as Error).message}`);
    }
    await res.body?.cancel();
    if (!res.ok) {
      this.info = null;
      throw new InferenceError(`HTTP ${res.status}`, res.status);
    }
  }

  async modelInfo(): Promise<ModelInfo> {
    if (this.info && Date.now() - this.info.at < 60_000) return this.info.value;
    const h = await this.health();
    const cls = h.model_card?.classifier ?? {};
    const value: ModelInfo = {
      modelVersion: [cls.run ?? 'unknown', cls.weights_md5?.slice(0, 8)].filter(Boolean).join(' · '),
      inferenceVersion: h.version ?? '',
      thresholdMethod: h.threshold_method ?? '',
      triageTarget: typeof h.triage_target === 'number' ? h.triage_target : null,
      inputGuardVersion: h.input_guard_version ?? 0,
      accuracy: classAccuracy(h.model_card),
      thresholds: h.thresholds ?? null,
      classStats: h.class_stats ?? null,
    };
    this.info = { value, at: Date.now() };
    return value;
  }
}
