import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { PNG } from 'pngjs';

/** Справжній PNG 16×16 з градієнтом (PDF зменшує й накладає його через pngjs). */
function gradientPng(size = 16): Buffer {
  const png = new PNG({ width: size, height: size });
  for (let i = 0; i < size * size; i++) {
    const v = Math.round(((i % size) / (size - 1)) * 255);
    png.data.set([v, v, v, 255], i * 4);
  }
  return PNG.sync.write(png);
}
export const PNG_1X1 = gradientPng();

/** «DICOM» для моків: 128 байт преамбули + DICM + JSON з тегами (справжній DICOM мокам не потрібен). */
export function fakeDicom(tags: Record<string, unknown>): Buffer {
  return Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.from(JSON.stringify(tags), 'utf8')]);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseFakeDicom(buf: Buffer): Record<string, any> | null {
  if (buf.length < 132 || buf.subarray(128, 132).toString('latin1') !== 'DICM') return null;
  try {
    return JSON.parse(buf.subarray(132).toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Розбір multipart/form-data (для мока моделі): ім'я поля -> байти. */
export function multipartParts(body: Buffer, contentType: string | undefined): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const b = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType ?? '');
  if (!b) return out;
  const sep = Buffer.from(`--${b[1] ?? b[2]}`);
  const crlf2 = Buffer.from([13, 10, 13, 10]);
  let pos = body.indexOf(sep);
  while (pos >= 0) {
    const next = body.indexOf(sep, pos + sep.length);
    if (next < 0) break;
    const part = body.subarray(pos + sep.length + 2, next - 2);
    const headEnd = part.indexOf(crlf2);
    const head = part.subarray(0, headEnd).toString('utf8');
    const name = /name="([^"]+)"/.exec(head)?.[1];
    if (name) out.set(name, part.subarray(headEnd + 4));
    pos = next;
  }
  return out;
}

function listen(handler: (req: IncomingMessage, res: ServerResponse, body: Buffer) => void): Promise<Server> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => handler(req, res, Buffer.concat(chunks)));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function urlOf(server: Server): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// ---------------------------------------------------------------------------------------------- Orthanc
export interface FakeStudyInput {
  patientId: string;
  /** Сценарій для мок-моделі (потрапляє у «файл» DICOM): high | low | unreliable | bad | flaky */
  scenario: string;
  date?: string; // YYYYMMDD
  time?: string;
  view?: string;
  modality?: string;
}

/** Мок REST Orthanc: журнал змін, дослідження / серії / інстанції, файли. Перевіряє Basic-автентифікацію. */
export class FakeOrthanc {
  server!: Server;
  readonly changes: { ChangeType: string; ID: string; ResourceType: string; Seq: number }[] = [];
  readonly studies = new Map<string, unknown>();
  readonly series = new Map<string, unknown[]>();
  readonly instances = new Map<string, unknown[]>();
  readonly files = new Map<string, Buffer>();
  requests: string[] = [];
  /** Тіла POST /instances (що api передав в Orthanc). */
  readonly uploaded: Buffer[] = [];
  /** PUT /modalities і C-STORE. */
  readonly modalities: { name: string; body: unknown }[] = [];
  readonly stored: { name: string; resources: string[] }[] = [];
  readonly uidToStudy = new Map<string, string>();
  private readonly sops = new Map<string, string>();
  private n = 0;

  constructor(private readonly auth: string) {}

  async start(): Promise<this> {
    this.server = await listen((req, res, body) => this.handle(req, res, body));
    return this;
  }

  get url(): string {
    return urlOf(this.server);
  }

  addStudy(s: FakeStudyInput, stable = true): { orthancId: string; uid: string } {
    const k = ++this.n;
    const orthancId = `study-${k}`;
    const uid = `1.2.826.0.1.${k}`;
    this.studies.set(orthancId, {
      ID: orthancId,
      MainDicomTags: {
        StudyInstanceUID: uid,
        StudyDate: s.date ?? '20261111',
        StudyTime: s.time ?? `10${String(k).padStart(2, '0')}00`,
      },
      PatientMainDicomTags: { PatientID: s.patientId, PatientName: 'ANON^TEST' },
      Series: [`series-${k}`],
    });
    this.series.set(orthancId, [
      { ID: `sr-${k}`, MainDicomTags: { Modality: 'SR' }, Instances: [`sr-inst-${k}`] },
      {
        ID: `series-${k}`,
        MainDicomTags: {
          Modality: s.modality ?? 'DX',
          ViewPosition: s.view ?? 'PA',
          SeriesInstanceUID: `series-uid-${k}`,
        },
        Instances: [`inst-${k}`],
      },
    ]);
    this.instances.set(`series-${k}`, [{ ID: `inst-${k}`, MainDicomTags: { InstanceNumber: '1' } }]);
    this.files.set(
      `inst-${k}`,
      fakeDicom({
        study_uid: uid,
        series_uid: `series-uid-${k}`,
        sop_uid: `sop-uid-${k}`,
        patient_id: s.patientId,
        modality: s.modality ?? 'DX',
        view: s.view ?? 'PA',
        case: `CASE:${s.scenario}:END`,
      }),
    );
    this.uidToStudy.set(uid, orthancId);
    this.push('NewStudy', orthancId);
    if (stable) this.push('StableStudy', orthancId);
    return { orthancId, uid };
  }

  /** Ще одна інстанція (нова серія) у вже наявному дослідженні — як апарат дослав знімок. */
  addInstance(orthancStudyId: string, s: { scenario: string; view?: string; modality?: string }): string {
    const st = this.studies.get(orthancStudyId) as { MainDicomTags: { StudyInstanceUID: string } };
    const n = ++this.n;
    return this.store(
      fakeDicom({
        study_uid: st.MainDicomTags.StudyInstanceUID,
        series_uid: `extra-series-${n}`,
        sop_uid: `extra-sop-${n}`,
        modality: s.modality ?? 'DX',
        view: s.view ?? '',
        case: `CASE:${s.scenario}:END`,
      }),
    ).ID;
  }

  /** POST /instances: розкласти «DICOM» за дослідженням / серією і додати зміни, як Orthanc. */
  store(body: Buffer): { ID: string; ParentStudy: string; ParentSeries: string; Status: string } {
    const t = parseFakeDicom(body);
    if (!t?.study_uid || !t.sop_uid) throw new Error('fake orthanc: не DICOM');
    const known = this.sops.get(String(t.sop_uid));
    if (known) {
      const [study, series, inst] = known.split('|');
      return { ID: inst, ParentStudy: study, ParentSeries: series, Status: 'AlreadyStored' };
    }
    let studyId = this.uidToStudy.get(String(t.study_uid));
    const isNew = !studyId;
    if (!studyId) {
      studyId = `study-u${++this.n}`;
      this.uidToStudy.set(String(t.study_uid), studyId);
      this.studies.set(studyId, {
        ID: studyId,
        MainDicomTags: {
          StudyInstanceUID: t.study_uid,
          StudyDate: t.date ?? '20261112',
          StudyTime: t.time ?? '101500',
        },
        PatientMainDicomTags: { PatientID: t.patient_id ?? '', PatientName: '' },
        Series: [],
      });
      this.series.set(studyId, []);
    }
    const list = this.series.get(studyId) as {
      ID: string;
      MainDicomTags: Record<string, string>;
      Instances: string[];
    }[];
    let series = list.find((x) => x.MainDicomTags.SeriesInstanceUID === t.series_uid);
    if (!series) {
      series = {
        ID: `series-u${++this.n}`,
        MainDicomTags: {
          Modality: t.modality ?? 'DX',
          ViewPosition: t.view ?? '',
          SeriesInstanceUID: t.series_uid,
          ...(t.manufacturer ? { Manufacturer: t.manufacturer } : {}),
          ...(t.series_description ? { SeriesDescription: t.series_description } : {}),
        },
        Instances: [],
      };
      list.push(series);
      this.instances.set(series.ID, []);
    }
    const instId = `inst-u${++this.n}`;
    series.Instances.push(instId);
    (this.instances.get(series.ID) as unknown[]).push({ ID: instId, MainDicomTags: { InstanceNumber: '1' } });
    this.files.set(instId, body);
    this.sops.set(String(t.sop_uid), `${studyId}|${series.ID}|${instId}`);
    if (isNew) this.push('NewStudy', studyId);
    this.push('StableStudy', studyId);
    return { ID: instId, ParentStudy: studyId, ParentSeries: series.ID, Status: 'Success' };
  }

  /** Серії MediScan AI у дослідженні (результати для PACS). */
  mediscanSeries(orthancStudyId: string): { Modality: string; uid: string; files: Buffer[] }[] {
    const list = (this.series.get(orthancStudyId) ?? []) as {
      ID: string;
      MainDicomTags: Record<string, string>;
      Instances: string[];
    }[];
    return list
      .filter((x) => x.MainDicomTags.SeriesDescription === 'MediScan AI')
      .map((x) => ({
        Modality: x.MainDicomTags.Modality,
        uid: x.MainDicomTags.SeriesInstanceUID,
        files: x.Instances.map((i) => this.files.get(i)!),
      }));
  }

  push(type: string, id: string): void {
    this.changes.push({ ChangeType: type, ID: id, ResourceType: 'Study', Seq: this.changes.length + 1 });
  }

  private handle(req: IncomingMessage, res: ServerResponse, body: Buffer): void {
    if (req.headers.authorization !== this.auth) return json(res, 401, { error: 'auth' });
    const u = new URL(req.url ?? '/', 'http://x');
    this.requests.push(u.pathname);
    const p = u.pathname.split('/').filter(Boolean);
    if (req.method === 'POST' && u.pathname === '/instances') {
      this.uploaded.push(body);
      try {
        return json(res, 200, this.store(body));
      } catch {
        return json(res, 400, { Message: 'Bad file format' });
      }
    }
    if (p[0] === 'modalities' && req.method === 'PUT') {
      this.modalities.push({ name: p[1], body: JSON.parse(body.toString('utf8')) });
      return json(res, 200, {});
    }
    if (p[0] === 'modalities' && p[2] === 'store' && req.method === 'POST') {
      const r = JSON.parse(body.toString('utf8')) as { Resources: string[] };
      this.stored.push({ name: p[1], resources: r.Resources });
      return json(res, 200, {});
    }
    if (p[0] === 'changes') {
      if (u.searchParams.has('last')) return json(res, 200, { Last: this.changes.length });
      const since = Number(u.searchParams.get('since') ?? 0);
      const limit = Number(u.searchParams.get('limit') ?? 100);
      const page = this.changes.filter((c) => c.Seq > since).slice(0, limit);
      const last = page.length ? page[page.length - 1].Seq : this.changes.length;
      return json(res, 200, { Changes: page, Done: last >= this.changes.length, Last: last });
    }
    if (p[0] === 'system') return json(res, 200, { Version: 'fake', DicomAet: 'MEDISCAN', DicomPort: 4242 });
    if (p[0] === 'studies' && p.length === 2) {
      const s = this.studies.get(p[1]);
      return s ? json(res, 200, s) : json(res, 404, {});
    }
    if (p[0] === 'studies' && p[2] === 'series') return json(res, 200, this.series.get(p[1]) ?? []);
    if (p[0] === 'series' && p[2] === 'instances') return json(res, 200, this.instances.get(p[1]) ?? []);
    if (p[0] === 'instances' && p[2] === 'file') {
      const f = this.files.get(p[1]);
      if (!f) return json(res, 404, {});
      res.writeHead(200, { 'Content-Type': 'application/dicom' });
      res.end(f);
      return;
    }
    json(res, 404, {});
  }
}

// ---------------------------------------------------------------------------------------------- inference
const NAMES: [string, string][] = [
  ['Atelectasis', 'Ателектаз'],
  ['Cardiomegaly', 'Кардіомегалія'],
  ['Consolidation', 'Консолідація'],
  ['Edema', 'Набряк легень'],
  ['Enlarged Cardiomediastinum', 'Розширення середостіння'],
  ['Fracture', 'Перелом'],
  ['Lung Lesion', 'Ураження легень'],
  ['Lung Opacity', 'Затемнення в легенях'],
  ['No Finding', 'Без патологій'],
  ['Pleural Effusion', 'Плевральний випіт'],
  ['Pleural Other', 'Інші плевральні патології'],
  ['Pneumonia', 'Пневмонія'],
  ['Pneumothorax', 'Пневмоторакс'],
  ['Support Devices', 'Медичні пристрої'],
];

function response(scenario: string, call: number) {
  const effusion = scenario === 'high' ? (call > 1 ? 0.9 : 0.85) : 0.1;
  const predictions = NAMES.map(([en, uk], id) => {
    let probability = 0.05;
    if (en === 'Pleural Effusion') probability = effusion;
    const deferred = scenario === 'low' || scenario === 'deferlikely' || scenario === 'critpossible';
    if (en === 'No Finding') probability = deferred ? 0.8 : scenario === 'high2' ? 0.05 : 0.2;
    if (en === 'Pleural Effusion' && scenario === 'high2') probability = 0.95;
    if (en === 'Support Devices') probability = 0.9;
    // «ймовірно», але некритичне і < 0.7 — «переглянути» навіть при deferrable
    if (en === 'Fracture' && scenario === 'deferlikely') probability = 0.6;
    const level = probability > 0.8 ? 'likely' : probability > 0.5 ? 'possible' : 'unlikely';
    if (en === 'Edema' && scenario === 'critpossible') {
      // критичний стан «можливо» (40 % при порозі 30 %) — ніколи не «можна відкласти»
      return {
        id,
        name_en: en,
        name_uk: uk,
        probability: 0.4,
        threshold: 0.3,
        is_detected: true,
        level: 'possible',
      };
    }
    if (en === 'Atelectasis' && scenario === 'modellikely') {
      // сервіс моделі (F1 + spec90) каже «ймовірно» при 42 %; за правилом API — «можливо» (< 50 %)
      return {
        id,
        name_en: en,
        name_uk: uk,
        probability: 0.42,
        threshold: 0.3,
        is_detected: true,
        level: 'likely',
      };
    }
    return {
      id,
      name_en: en,
      name_uk: uk,
      probability,
      threshold: 0.5,
      is_detected: probability > 0.5,
      level,
    };
  });
  const unreliable = scenario === 'unreliable';
  return {
    status: 'success',
    // друге речення суперечить «ймовірному» плевральному випоту (сценарій high) — API має його позначити
    global_report: unreliable
      ? ''
      : 'Small left pleural effusion.\nThere is no pleural effusion or pneumothorax.',
    predictions,
    removed_sentences: [],
    input_warnings: unreliable
      ? [{ code: 'not_frontal', severity: 'severe', message: 'Схоже, це не фронтальна проєкція.' }]
      : [],
    ood_score: unreliable ? 0.9 : 0.1,
    unreliable,
    triage: {
      score: 1 - predictions[8].probability,
      threshold: 0.7657,
      decision:
        scenario === 'low' || scenario === 'deferlikely' || scenario === 'critpossible'
          ? 'deferrable'
          : 'review',
      target_sensitivity: 0.95,
    },
    image: { width: 1024, height: 900 },
    dicom: { modality: 'DX', photometric: 'MONOCHROME2', bits_stored: 8, histeq: false },
  };
}

/** Мок сервісу моделі. Сценарій береться з «файлу» DICOM (CASE:<сценарій>). */
export class FakeInference {
  server!: Server;
  calls: { path: string; scenario: string }[] = [];
  down = false;
  /** Виклики /v1/wrap-image: meta і вхідний файл (щоб перевірити, що в Orthanc іде не оригінал). */
  readonly wraps: { meta: Record<string, unknown>; input: Buffer }[] = [];
  /** Виклики /v1/dicom-sr і /v1/dicom-sc: payload. */
  readonly srs: Record<string, unknown>[] = [];
  /** Поля налаштувань у запитах /v1/analyze-dicom (фаза 4: threshold_method, triage_target від адміністратора). */
  readonly analyzeFields: Record<string, string>[] = [];
  readonly scs: Record<string, unknown>[] = [];

  async start(): Promise<this> {
    this.server = await listen((req, res, body) => this.handle(req, res, body));
    return this;
  }

  get url(): string {
    return urlOf(this.server);
  }

  count(path: string, scenario?: string): number {
    return this.calls.filter((c) => c.path === path && (!scenario || c.scenario === scenario)).length;
  }

  private handle(req: IncomingMessage, res: ServerResponse, body: Buffer): void {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (this.down) return json(res, 503, { detail: 'down' });
    if (path === '/v1/health') {
      return json(res, 200, {
        status: 'ok',
        version: '0.1.0',
        threshold_method: 'f1',
        triage_target: 0.95,
        input_guard_version: 2,
        model_card: {
          classifier: {
            run: 'run_test',
            arch: 'convnext_small',
            weights_md5: '0123456789abcdef',
            params_m: 49.5,
          },
          nlp: { decoder: 'transformer' },
          metrics: {
            val_macro_auroc_14: 0.8121,
            test_macro_auroc_14: 0.8104,
            nih_test: { macro_auroc_10_classes: 0.785 },
            // частина метрик run_059: < 0.75 — «низька точність моделі»
            test_per_class_auroc: {
              Atelectasis: 0.7817,
              'Enlarged Cardiomediastinum': 0.7224,
              'Lung Opacity': 0.6898,
              'Pleural Effusion': 0.8924,
              Pneumonia: 0.7333,
            },
          },
        },
        nlp_loaded: true,
        threshold_methods: ['youden', 'f1', 'spec90'],
        triage_points: {
          '0.95': { sensitivity: 0.95, specificity: 0.5, deferred_share: 0.095 },
          '0.98': { sensitivity: 0.98, specificity: 0.3, deferred_share: 0.045 },
        },
      });
    }
    const parts = multipartParts(body, req.headers['content-type']);
    const file = parts.get('file') ?? Buffer.alloc(0);
    if (path === '/v1/dicom-meta') {
      const t = parseFakeDicom(file);
      if (!t) return json(res, 400, { detail: 'Файл не є коректним DICOM' });
      if (!['CR', 'DX'].includes(String(t.modality))) {
        return json(res, 400, {
          detail: `Підтримуються лише рентгенограми (Modality CR / DX), а в файлі Modality = ${t.modality}`,
        });
      }
      return json(res, 200, {
        study_uid: t.study_uid,
        series_uid: t.series_uid,
        sop_uid: t.sop_uid,
        sop_class_uid: '1.2.840.10008.5.1.4.1.1.1.1',
        modality: t.modality,
        view_position: t.view || null,
        patient_id: t.patient_id ?? '',
        manufacturer: '',
        series_description: '',
      });
    }
    if (path === '/v1/wrap-image') {
      if (file.includes('BROKEN')) {
        return json(res, 400, { detail: 'Не вдалося прочитати зображення (файл пошкоджено?)' });
      }
      const meta = JSON.parse(parts.get('meta')?.toString('utf8') ?? '{}') as Record<string, string>;
      this.wraps.push({ meta, input: file });
      const scn = /SCN:(\w+):END/.exec(file.toString('latin1'))?.[1] ?? 'low';
      res.writeHead(200, { 'Content-Type': 'application/dicom' });
      res.end(
        fakeDicom({
          study_uid: meta.study_uid,
          series_uid: meta.series_uid,
          sop_uid: meta.sop_uid,
          patient_id: meta.patient_id,
          modality: 'DX',
          view: meta.view_position,
          series_description: meta.device === 'mobile' ? 'Фото з телефона' : 'Завантажено вручну',
          date: meta.date,
          time: meta.time,
          case: `CASE:${scn}:END`,
        }),
      );
      return;
    }
    if (path === '/v1/dicom-sr' || path === '/v1/dicom-sc') {
      const orig = parseFakeDicom(file);
      const payload = JSON.parse(parts.get('payload')?.toString('utf8') ?? '{}') as Record<string, unknown>;
      (path === '/v1/dicom-sr' ? this.srs : this.scs).push(payload);
      res.writeHead(200, { 'Content-Type': 'application/dicom' });
      res.end(
        fakeDicom({
          study_uid: orig?.study_uid,
          series_uid: payload.series_uid,
          sop_uid: payload.sop_uid,
          modality: path === '/v1/dicom-sr' ? 'SR' : 'OT',
          manufacturer: 'MediScan',
          series_description: 'MediScan AI',
          kind: payload.kind,
        }),
      );
      return;
    }
    const scenario = /CASE:(\w+):END/.exec(body.toString('latin1'))?.[1] ?? 'unknown';
    this.calls.push({ path, scenario });
    const n = this.count(path, scenario);
    if (path === '/v1/analyze-dicom') {
      const fields: Record<string, string> = {};
      for (const k of ['threshold_method', 'triage_target']) {
        const v = parts.get(k);
        if (v) fields[k] = v.toString('utf8');
      }
      this.analyzeFields.push(fields);
      if (scenario === 'bad')
        return json(res, 400, { detail: 'Підтримуються лише рентгенограми (Modality CR / DX)' });
      if (scenario === 'flaky' && n === 1) return json(res, 500, { detail: 'Внутрішня помилка' });
      const r = response(scenario === 'flaky' ? 'high' : scenario, n);
      return json(res, 200, {
        ...r,
        threshold_method: fields.threshold_method ?? 'f1',
        triage: { ...r.triage, target_sensitivity: Number(fields.triage_target ?? 0.95) },
      });
    }
    if (path === '/v1/render' || path === '/v1/heatmap-dicom') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG_1X1);
      return;
    }
    json(res, 404, {});
  }
}
