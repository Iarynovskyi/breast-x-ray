"""PPV рівня «ймовірно» до і після зміни правила рівнів (виправлення після ручної перевірки, 13.11.2026).

Вхід — готові прогнози дослідницького репозиторію (`predictions_test.npz`: logits + labels; знімки не потрібні й
не читаються) і пакет моделі (`calibration.json`, `thresholds.json`, `labels.json`).

  python tools/eval/level_ppv.py --npz <run>/predictions_test.npz --bundle model-bundle [--method f1] [--md out.md]

Правила (дзеркало, для оцінки; у системі правило живе лише в apps/api/src/common/levels.ts):
  до   — сервіс моделі: lo/hi = min/max(F1, spec90); «ймовірно» = p ≥ hi; «Без патологій» при патології ≤ «можливо»;
  після — API: «ймовірно» = p ≥ поріг активного методу і p ≥ 0.5; «можливо» = від порогу до 0.5.
Мітки: 1 — є, 0 — немає, -1 (невизначено в звіті) і NaN — виключаються з PPV (як і в AUROC дослідницького репо).
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

LIKELY_MIN = 0.5
NON_PATHOLOGY = {"No Finding", "Support Devices"}


def load(bundle: Path) -> tuple[list[str], np.ndarray, np.ndarray, dict]:
    lab = json.loads((bundle / "labels.json").read_text(encoding="utf-8"))
    cal = json.loads((bundle / "calibration.json").read_text(encoding="utf-8"))
    thr = json.loads((bundle / "thresholds.json").read_text(encoding="utf-8"))
    labels = lab["labels"]
    a = np.array([cal["params"]["a"][k] for k in labels], dtype=np.float32)
    b = np.array([cal["params"]["b"][k] for k in labels], dtype=np.float32)
    return labels, a, b, thr


def levels_before(p: np.ndarray, labels: list[str], thr: dict, method: str) -> np.ndarray:
    """0 / 1 / 2 — як runtime.decide сервісу моделі (не змінюється)."""
    f1 = np.array([thr["sets"]["f1"].get(n, 0.5) for n in labels])
    s90 = np.array([thr["sets"]["spec90"].get(n, 0.5) for n in labels])
    lo, hi = np.minimum(f1, s90), np.maximum(f1, s90)
    lev = (p >= lo).astype(np.int8) + (p >= hi).astype(np.int8)
    act = np.array([thr["sets"][method].get(n, thr["default_threshold"]) for n in labels])
    path = [i for i, n in enumerate(labels) if n not in NON_PATHOLOGY]
    nf = labels.index("No Finding")
    any_path = (p[:, path] >= act[path]).any(axis=1)
    lev[any_path, nf] = np.minimum(lev[any_path, nf], 1)
    return lev


def levels_after(p: np.ndarray, labels: list[str], thr: dict, method: str) -> np.ndarray:
    """0 / 1 / 2 — правило API (apps/api/src/common/levels.ts)."""
    act = np.array([thr["sets"][method].get(n, thr["default_threshold"]) for n in labels])
    above = p >= act
    lev = above.astype(np.int8) + (above & (p >= LIKELY_MIN)).astype(np.int8)
    path = [i for i, n in enumerate(labels) if n not in NON_PATHOLOGY]
    nf = labels.index("No Finding")
    any_path = above[:, path].any(axis=1)
    lev[any_path, nf] = np.minimum(lev[any_path, nf], 1)
    return lev


def ppv(lev: np.ndarray, y: np.ndarray, k: int) -> tuple[int, int, int, float | None]:
    """(знімків «ймовірно», з них з визначеною міткою, TP, PPV)."""
    sel = lev[:, k] == 2
    known = sel & np.isin(y[:, k], (0.0, 1.0))
    tp = int((known & (y[:, k] == 1.0)).sum())
    n_known = int(known.sum())
    return int(sel.sum()), n_known, tp, (tp / n_known if n_known else None)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--npz", required=True, type=Path)
    ap.add_argument("--bundle", default=Path("model-bundle"), type=Path)
    ap.add_argument("--method", default="f1", choices=["f1", "youden", "spec90"])
    ap.add_argument("--title", default="")
    ap.add_argument("--md", type=Path)
    args = ap.parse_args()

    labels, a, b, thr = load(args.bundle)
    d = np.load(args.npz, allow_pickle=False)
    logits, y = d["logits"].astype(np.float32), d["labels"].astype(np.float32)
    p = (1.0 / (1.0 + np.exp(-(logits * a + b)))).astype(np.float64)
    n = len(p)
    before, after = levels_before(p, labels, thr, args.method), levels_after(p, labels, thr, args.method)
    act = {k: thr["sets"][args.method].get(k, thr["default_threshold"]) for k in labels}
    hi = {k: max(thr["sets"]["f1"].get(k, 0.5), thr["sets"]["spec90"].get(k, 0.5)) for k in labels}

    rows = [
        f"### {args.title or args.npz.name}: PPV рівня «ймовірно» до і після "
        f"({n} знімків, поріг «можливо» — {args.method})",
        "",
        "| Стан | Межа «ймовірно» до → після | «Ймовірно» до | PPV до | «Ймовірно» після | PPV після | Δ PPV |",
        "|---|---|---:|---:|---:|---:|---:|",
    ]
    tot_b, tot_a = [0, 0], [0, 0]
    for k, name in enumerate(labels):
        if not np.isin(y[:, k], (0.0, 1.0)).any() or not (y[:, k] == 1.0).any():
            continue  # стану немає в мітках цього набору (NIH — 10 спільних)
        nb, kb, tb, pb = ppv(before, y, k)
        na, ka, ta, pa = ppv(after, y, k)
        if name not in NON_PATHOLOGY:
            tot_b[0] += kb
            tot_b[1] += tb
            tot_a[0] += ka
            tot_a[1] += ta
        f = lambda v: "—" if v is None else f"{v:.3f}"  # noqa: E731
        delta = "—" if pb is None or pa is None else f"{pa - pb:+.3f}"
        rows.append(
            f"| {name} | {hi[name]:.3f} → {max(act[name], LIKELY_MIN):.3f} | {nb} ({100 * nb / n:.1f} %) | {f(pb)} "
            f"| {na} ({100 * na / n:.1f} %) | {f(pa)} | {delta} |"
        )
    path = [i for i, nm in enumerate(labels) if nm not in NON_PATHOLOGY]
    hb = (before[:, path] == 2).any(axis=1).mean()
    ha = (after[:, path] == 2).any(axis=1).mean()
    pooled = lambda t: "—" if not t[0] else f"{t[1] / t[0]:.3f}"  # noqa: E731
    rows += [
        f"| **Патології разом** (без «Без патологій» і пристроїв) | | {tot_b[0]} | **{pooled(tot_b)}** | {tot_a[0]} "
        f"| **{pooled(tot_a)}** | |",
        "",
        f"Знімків хоча б з однією патологією «ймовірно» (кандидати в «першочергово»): до {100 * hb:.1f} %, "
        f"після {100 * ha:.1f} %.",
        "",
        "PPV рахується лише по знімках з визначеною міткою (0 / 1); мітка «невизначено» (-1) виключена. "
        "Кількість «ймовірно» — усі знімки, включно з невизначеними мітками.",
    ]
    text = "\n".join(rows)
    print(text)
    if args.md:
        args.md.write_text(text + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
