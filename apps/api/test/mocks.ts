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
  private n = 0;

  constructor(private readonly auth: string) {}

  async start(): Promise<this> {
    this.server = await listen((req, res) => this.handle(req, res));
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
        MainDicomTags: { Modality: s.modality ?? 'DX', ViewPosition: s.view ?? 'PA' },
        Instances: [`inst-${k}`],
      },
    ]);
    this.instances.set(`series-${k}`, [{ ID: `inst-${k}`, MainDicomTags: { InstanceNumber: '1' } }]);
    this.files.set(`inst-${k}`, Buffer.from(`DICM-FAKE CASE:${s.scenario}:END`));
    this.push('NewStudy', orthancId);
    if (stable) this.push('StableStudy', orthancId);
    return { orthancId, uid };
  }

  push(type: string, id: string): void {
    this.changes.push({ ChangeType: type, ID: id, ResourceType: 'Study', Seq: this.changes.length + 1 });
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    if (req.headers.authorization !== this.auth) return json(res, 401, { error: 'auth' });
    const u = new URL(req.url ?? '/', 'http://x');
    this.requests.push(u.pathname);
    const p = u.pathname.split('/').filter(Boolean);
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
    if (en === 'No Finding') probability = scenario === 'low' || scenario === 'deferlikely' ? 0.8 : 0.2;
    if (en === 'Support Devices') probability = 0.9;
    if (en === 'Fracture' && scenario === 'deferlikely') probability = 0.9;
    const level = probability > 0.8 ? 'likely' : probability > 0.5 ? 'possible' : 'unlikely';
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
      decision: scenario === 'low' || scenario === 'deferlikely' ? 'deferrable' : 'review',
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
        model_card: { classifier: { run: 'run_test', weights_md5: '0123456789abcdef' } },
      });
    }
    const scenario = /CASE:(\w+):END/.exec(body.toString('latin1'))?.[1] ?? 'unknown';
    this.calls.push({ path, scenario });
    const n = this.count(path, scenario);
    if (path === '/v1/analyze-dicom') {
      if (scenario === 'bad')
        return json(res, 400, { detail: 'Підтримуються лише рентгенограми (Modality CR / DX)' });
      if (scenario === 'flaky' && n === 1) return json(res, 500, { detail: 'Внутрішня помилка' });
      return json(res, 200, response(scenario === 'flaky' ? 'high' : scenario, n));
    }
    if (path === '/v1/render' || path === '/v1/heatmap-dicom') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG_1X1);
      return;
    }
    json(res, 404, {});
  }
}
