type Ci = [number, number];

export interface PreviousRun {
  run: string;
  auroc: number;
  delta: number;
  deltaCi95: Ci | null;
}

export interface ClassAuroc {
  auroc: number;
  ci95: Ci | null;
  positives: number | null;
  outsideMacro?: boolean;
}

export interface RadiologistSet {
  macroAuroc: number;
  ci95: Ci | null;
  images: number | null;
  studies: number | null;
  patients: number | null;
  classes: string[];
  previous: PreviousRun | null;
  perClass: Record<string, ClassAuroc>;
}

export interface TriagePoint {
  sensitivity: number;
  deferredShare: number | null;
  missedAbnormal: number | null;
}

export interface RadiologistMetrics {
  chexpert: RadiologistSet | null;
  mimic: RadiologistSet | null;
  nih: { macroAuroc10: number; images: number | null; previous: PreviousRun | null } | null;
  triageTest: {
    sens98: TriagePoint | null;
    sens95: TriagePoint | null;
    original?: { sens98: TriagePoint | null; sens95: TriagePoint | null } | null;
  } | null;
}

export interface Rate {
  rate: number;
  ci95: Ci | null;
  k: number | null;
  n: number | null;
}

export interface InputCheck {
  arch: string | null;
  threshold: number;
  softThreshold: number | null;
  xray: { hardClean: Rate | null; hardPhoto: Rate | null; softClean: Rate | null; softPhoto: Rate | null };
  notXray: Record<string, Rate>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ci = (v: unknown): Ci | null =>
  Array.isArray(v) && v.length === 2 && num(v[0]) !== null && num(v[1]) !== null ? [v[0], v[1]] : null;
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function currentKey(keys: string[], run: string): string | null {
  return keys.filter((k) => run.startsWith(k)).sort((a, b) => b.length - a.length)[0] ?? null;
}

function previousRun(v: unknown, run: string): PreviousRun | null {
  const o = obj(v);
  if (!o) return null;
  const runs = Object.keys(o).filter((k) => k !== 'delta' && k !== 'delta_ci95' && num(o[k]) !== null);
  const cur = currentKey(runs, run);
  const prev = runs.find((k) => k !== cur);
  const delta = num(o.delta);
  if (!prev || delta === null) return null;
  return { run: prev, auroc: o[prev] as number, delta, deltaCi95: ci(o.delta_ci95) };
}

function radSet(v: unknown, run: string, macroKey: string): RadiologistSet | null {
  const o = obj(v);
  const macro = num(o?.[macroKey]);
  if (!o || macro === null) return null;
  const perClass: Record<string, ClassAuroc> = {};
  for (const [name, m] of Object.entries(obj(o.per_class) ?? {})) {
    const c = obj(m);
    const auroc = num(c?.auroc);
    if (auroc !== null) perClass[name] = { auroc, ci95: ci(c?.ci95), positives: num(c?.pos) };
  }
  for (const [key, m] of Object.entries(o)) {
    const match = /^(\w+)_outside_macro$/.exec(key);
    const c = obj(m);
    const auroc = num(c?.auroc);
    if (!match || auroc === null) continue;
    const name = match[1].charAt(0).toUpperCase() + match[1].slice(1);
    perClass[name] = { auroc, ci95: ci(c?.ci95), positives: num(c?.pos), outsideMacro: true };
  }
  return {
    macroAuroc: macro,
    ci95: ci(o.macro_ci95),
    images: num(o.n_images),
    studies: num(o.n_studies),
    patients: num(o.n_patients),
    classes: Array.isArray(o.classes) ? o.classes.filter((c): c is string => typeof c === 'string') : [],
    previous: previousRun(pairedKey(o), run),
    perClass,
  };
}

function pairedKey(o: Record<string, unknown>): unknown {
  const key = Object.keys(o).find((k) => k.startsWith('paired_vs_'));
  return key ? o[key] : null;
}

function triagePoint(v: unknown): TriagePoint | null {
  const p = obj(v);
  const sensitivity = num(p?.sensitivity);
  if (!p || sensitivity === null) return null;
  return { sensitivity, deferredShare: num(p.deferred_share), missedAbnormal: num(p.missed_abnormal) };
}

function triagePair(v: unknown): { sens98: TriagePoint | null; sens95: TriagePoint | null } | null {
  const sens98 = triagePoint(obj(v)?.['0.98']);
  const sens95 = triagePoint(obj(v)?.['0.95']);
  return sens98 || sens95 ? { sens98, sens95 } : null;
}

function rate(v: unknown): Rate | null {
  const o = obj(v);
  const r = num(o?.rate);
  return o && r !== null ? { rate: r, ci95: ci(o.ci95), k: num(o.k), n: num(o.n) } : null;
}

export function inputCheck(card: unknown, gate: unknown): InputCheck | null {
  const g = obj(gate);
  const threshold = num(g?.threshold);
  if (!g || threshold === null) return null;
  const test = obj(obj(obj(card)?.xray_gate_eval)?.test);
  const hard = obj(test?.hard) ?? {};
  const soft = obj(test?.soft) ?? {};
  const notXray: Record<string, Rate> = {};
  for (const [key, v] of Object.entries(hard)) {
    const r = rate(v);
    if (key.startsWith('neg/') && r) notXray[key.slice(4)] = r;
  }
  const pos = (o: Record<string, unknown>, kind: string) =>
    rate(Object.entries(o).find(([k]) => k.startsWith('pos/') && k.endsWith(`/${kind}`))?.[1]);
  return {
    arch: typeof g.arch === 'string' ? g.arch : null,
    threshold,
    softThreshold: num(g.soft_threshold),
    xray: {
      hardClean: pos(hard, 'clean'),
      hardPhoto: pos(hard, 'photo'),
      softClean: pos(soft, 'clean'),
      softPhoto: pos(soft, 'photo'),
    },
    notXray,
  };
}

export function radiologistMetrics(
  card: unknown,
  triageTest?: unknown,
  triageByLabels?: unknown,
): RadiologistMetrics | null {
  const c = obj(card);
  const r = obj(c?.radiologist_metrics);
  if (!c || !r) return null;
  const run = typeof obj(c.classifier)?.run === 'string' ? (obj(c.classifier)!.run as string) : '';
  const nih = obj(r.nih_test_external);
  const nihMacro = num(nih?.macro_auroc_10_classes);
  const main = triagePair(triageTest);
  const original = triagePair(obj(triageByLabels)?.original);
  return {
    chexpert: radSet(r.chexpert_valid_radiologists, run, 'macro_auroc'),
    mimic: radSet(r.mimic_test_set_labeled_radiologists, run, 'macro_auroc_masked_parents'),
    nih:
      nih && nihMacro !== null
        ? {
            macroAuroc10: nihMacro,
            images: num(nih.n_images),
            previous: previousRun(pairedKey(nih), run),
          }
        : null,
    triageTest: main ? { ...main, original } : null,
  };
}
