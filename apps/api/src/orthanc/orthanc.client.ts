import { Inject, Injectable } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../config/config';
import { pickSeries } from './frontal';

export interface OrthancChange {
  ChangeType: string;
  ID: string;
  ResourceType: string;
  Seq: number;
  Date?: string;
}

export interface OrthancChanges {
  Changes: OrthancChange[];
  Done: boolean;
  Last: number;
}

export interface OrthancStudy {
  ID: string;
  MainDicomTags: Record<string, string | undefined>;
  PatientMainDicomTags?: Record<string, string | undefined>;
  Series: string[];
}

export interface OrthancSeries {
  ID: string;
  MainDicomTags: Record<string, string | undefined>;
  Instances: string[];
}

export interface OrthancInstance {
  ID: string;
  MainDicomTags: Record<string, string | undefined>;
  IndexInSeries?: number;
}

export class OrthancError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'OrthancError';
  }
}

/** REST-клієнт Orthanc (Basic-автентифікація; адреса — внутрішня мережа compose або 127.0.0.1). */
@Injectable()
export class OrthancClient {
  private readonly base: string;
  private readonly auth: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.base = config.ORTHANC_URL.replace(/\/+$/, '');
    this.auth = `Basic ${Buffer.from(`${config.ORTHANC_USER}:${config.ORTHANC_PASSWORD}`).toString('base64')}`;
  }

  private async request(path: string, timeoutMs = 15_000): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        headers: { Authorization: this.auth },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new OrthancError(`Orthanc недоступний: ${(e as Error).message}`);
    }
    if (!res.ok) {
      // шлях містить лише Orthanc ID (хеш), даних пацієнта в ньому немає
      throw new OrthancError(`Orthanc ${path.split('?')[0]}: HTTP ${res.status}`, res.status);
    }
    return res;
  }

  private async json<T>(path: string): Promise<T> {
    return (await (await this.request(path)).json()) as T;
  }

  changes(since: number, limit = 100): Promise<OrthancChanges> {
    return this.json(`/changes?since=${since}&limit=${limit}`);
  }

  /** Останній Seq журналу змін (для перевірки, чи журнал не скинуто разом з базою Orthanc). */
  async lastSeq(): Promise<number> {
    const r = await this.json<{ Last: number }>('/changes?last');
    return r.Last;
  }

  study(id: string): Promise<OrthancStudy> {
    return this.json(`/studies/${encodeURIComponent(id)}`);
  }

  seriesOfStudy(studyId: string): Promise<OrthancSeries[]> {
    return this.json(`/studies/${encodeURIComponent(studyId)}/series`);
  }

  instancesOfSeries(seriesId: string): Promise<OrthancInstance[]> {
    return this.json(`/series/${encodeURIComponent(seriesId)}/instances`);
  }

  async instanceFile(instanceId: string): Promise<Buffer> {
    const res = await this.request(`/instances/${encodeURIComponent(instanceId)}/file`, 60_000);
    return Buffer.from(await res.arrayBuffer());
  }

  /**
   * Інстанція для аналізу й показу: перша (за InstanceNumber) у найкращій рентгенівській серії
   * (PA > AP > невідома > бічна, див. frontal.ts) + ViewPosition цієї серії (null — не вказано).
   * null — у дослідженні немає рентгенограми.
   */
  async firstXrayInstance(
    studyId: string,
  ): Promise<{ instanceId: string; viewPosition: string | null } | null> {
    const series = pickSeries(await this.seriesOfStudy(studyId));
    if (!series) return null;
    const instances = await this.instancesOfSeries(series.ID);
    const num = (i: OrthancInstance) => Number(i.MainDicomTags.InstanceNumber ?? i.IndexInSeries ?? 0);
    instances.sort((a, b) => num(a) - num(b));
    if (!instances.length) return null;
    const view = (series.MainDicomTags.ViewPosition ?? '').trim().toUpperCase();
    return { instanceId: instances[0].ID, viewPosition: view || null };
  }

  system(): Promise<{ Version: string; DicomAet: string; DicomPort: number }> {
    return this.json('/system');
  }
}
