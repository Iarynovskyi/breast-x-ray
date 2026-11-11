import { Inject, Injectable } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../config/config';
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
}

/** Поля /v1/health, які використовує API (решта model_card — без типізації). */
export interface InferenceHealth {
  status?: string;
  version?: string;
  device?: string;
  threshold_method?: string;
  triage_target?: number | null;
  input_guard_version?: number;
  model_card?: { classifier?: { run?: string; weights_md5?: string } } & Record<string, unknown>;
}

export interface ModelInfo {
  modelVersion: string;
  inferenceVersion: string;
  thresholdMethod: string;
  triageTarget: number | null;
  inputGuardVersion: number;
}

/** Помилка сервісу моделі. client = true — вхід відхилено (HTTP 4xx), повтор не допоможе. */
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

/** Клієнт внутрішнього сервісу моделі (services/inference). */
@Injectable()
export class InferenceClient {
  private readonly base: string;
  private readonly timeoutMs: number;
  private info: { value: ModelInfo; at: number } | null = null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.base = config.INFERENCE_URL.replace(/\/+$/, '');
    this.timeoutMs = config.INFERENCE_TIMEOUT_MS;
  }

  private async post(path: string, dicom: Buffer, fields: Record<string, string> = {}): Promise<Response> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(dicom)], { type: 'application/dicom' }), 'image.dcm');
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new InferenceError(`Сервіс моделі недоступний: ${(e as Error).message}`);
    }
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { detail?: unknown };
        if (typeof body.detail === 'string') detail = body.detail;
      } catch {
        /* тіло не JSON */
      }
      throw new InferenceError(detail, res.status, res.status >= 400 && res.status < 500);
    }
    return res;
  }

  async analyzeDicom(dicom: Buffer): Promise<AnalyzeDicomResponse> {
    return (await (await this.post('/v1/analyze-dicom', dicom)).json()) as AnalyzeDicomResponse;
  }

  /** PNG: 8-бітне зображення, яке бачить модель (до resize і pad). */
  async render(dicom: Buffer): Promise<Buffer> {
    return Buffer.from(await (await this.post('/v1/render', dicom)).arrayBuffer());
  }

  /** PNG: сіра маска CAM 0..255 у розмірі render. */
  async heatmapMask(dicom: Buffer, diseaseId: number): Promise<Buffer> {
    const res = await this.post('/v1/heatmap-dicom', dicom, {
      disease_id: String(diseaseId),
      format: 'mask',
    });
    return Buffer.from(await res.arrayBuffer());
  }

  async health(): Promise<InferenceHealth> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/v1/health`, { signal: AbortSignal.timeout(5000) });
    } catch (e) {
      throw new InferenceError(`Сервіс моделі недоступний: ${(e as Error).message}`);
    }
    if (!res.ok) throw new InferenceError(`HTTP ${res.status}`, res.status);
    return (await res.json()) as InferenceHealth;
  }

  /** Версія моделі для Analysis.modelVersion (кеш 60 с). */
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
    };
    this.info = { value, at: Date.now() };
    return value;
  }
}
