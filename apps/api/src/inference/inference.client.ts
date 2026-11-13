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
  /** Набір порогів, з яким оцінено (фаза 4: задається адміністратором на запит). */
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
  date: string;
  time: string;
  tz_offset: string;
  device: 'desktop' | 'mobile';
}

/** Поля /v1/health, які використовує API (решта model_card — без типізації). */
export interface InferenceHealth {
  status?: string;
  version?: string;
  device?: string;
  threshold_method?: string;
  triage_target?: number | null;
  threshold_methods?: string[];
  /** Цілі сортування з метриками на val: чутливість, специфічність, частка відкладених. */
  triage_points?: Record<string, { sensitivity?: number; specificity?: number; deferred_share?: number }>;
  nlp_loaded?: boolean;
  input_guard_version?: number;
  model_card?: { classifier?: { run?: string; weights_md5?: string } } & Record<string, unknown>;
}

export interface ModelInfo {
  modelVersion: string;
  inferenceVersion: string;
  thresholdMethod: string;
  triageTarget: number | null;
  inputGuardVersion: number;
  /** AUROC по станах на тестовій вибірці (model_card) — для позначки «низька точність». */
  testAuroc: Record<string, number> | null;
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

  /** opts — налаштування адміністратора (threshold_method, triage_target); не задано — значення сервісу моделі. */
  async analyzeDicom(dicom: Buffer, opts: Record<string, string> = {}): Promise<AnalyzeDicomResponse> {
    return (await (await this.post('/v1/analyze-dicom', dicom, opts)).json()) as AnalyzeDicomResponse;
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

  // ------------------------------------------------------------------ DICOM для завантажень і PACS (фаза 3)
  /** Заголовок завантаженого DICOM + перевірка пікселів. PatientID — лише для псевдоніма, ніде не зберігається. */
  async dicomMeta(dicom: Buffer): Promise<DicomMeta> {
    return (await (await this.post('/v1/dicom-meta', dicom)).json()) as DicomMeta;
  }

  /** JPEG / PNG -> DICOM Secondary Capture (без EXIF / GPS). */
  async wrapImage(image: Buffer, kind: 'jpeg' | 'png', meta: WrapMeta): Promise<Buffer> {
    const file =
      kind === 'png' ? { type: 'image/png', name: 'image.png' } : { type: 'image/jpeg', name: 'image.jpg' };
    const res = await this.post('/v1/wrap-image', image, { meta: JSON.stringify(meta) }, file);
    return Buffer.from(await res.arrayBuffer());
  }

  /** DICOM SR з результатами (у дослідженні оригінальної інстанції). */
  async resultsSr(original: Buffer, payload: Record<string, unknown>): Promise<Buffer> {
    const res = await this.post('/v1/dicom-sr', original, { payload: JSON.stringify(payload) });
    return Buffer.from(await res.arrayBuffer());
  }

  /** Secondary Capture: знімок + теплова карта + текст. */
  async resultsSc(original: Buffer, payload: Record<string, unknown>): Promise<Buffer> {
    const res = await this.post('/v1/dicom-sc', original, { payload: JSON.stringify(payload) });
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
      testAuroc:
        (h.model_card as { metrics?: { test_per_class_auroc?: Record<string, number> } } | undefined)?.metrics
          ?.test_per_class_auroc ?? null,
    };
    this.info = { value, at: Date.now() };
    return value;
  }
}
