"""Як зміниться розподіл ризику після правила «критичні стани + P ≥ 0.7» (ручне тестування, 13.11.2026).

  python tools/eval/risk_shift.py --npz <run>/predictions_test.npz --bundle model-bundle
      [--target sens_98] [--md out.md]

Дзеркало правил для оцінки (у системі вони живуть лише в apps/api/src/analysis/risk.ts і common/levels.ts):
  до   — high: triage review і патологія «ймовірно» (p ≥ 0.5); low: deferrable і жодної патології «ймовірно»;
  після — high: критичний стан «ймовірно» або будь-яка патологія з p ≥ 0.7;
          low: deferrable, жодної патології «ймовірно» і жодного критичного стану «можливо» / «ймовірно»; інакше mid.
Пропуск — знімок з патологією за мітками (будь-яка з 12 патологій = 1) у «можна відкласти».
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from level_ppv import NON_PATHOLOGY, levels_after, load

CRITICAL = ("Pneumothorax", "Pleural Effusion", "Edema")
HIGH_P = 0.7


def risks(p: np.ndarray, labels: list[str], thr: dict, triage: dict, target: str) -> tuple[np.ndarray, np.ndarray]:
    lev = levels_after(p, labels, thr, "f1")
    path = [i for i, n in enumerate(labels) if n not in NON_PATHOLOGY]
    crit = [labels.index(c) for c in CRITICAL]
    nf = labels.index("No Finding")
    deferrable = (1.0 - p[:, nf]) < triage["thresholds"][target]
    likely_path = (lev[:, path] == 2).any(axis=1)
    old = np.where(deferrable, np.where(likely_path, 1, 2), np.where(likely_path, 0, 1))  # 0 high, 1 mid, 2 low
    high = (lev[:, crit] == 2).any(axis=1) | (p[:, path] >= HIGH_P).any(axis=1)
    block = likely_path | (lev[:, crit] >= 1).any(axis=1)
    new = np.where(high, 0, np.where(deferrable & ~block, 2, 1))
    return old, new


def main() -> None:
    import json

    ap = argparse.ArgumentParser()
    ap.add_argument("--npz", required=True, type=Path)
    ap.add_argument("--bundle", default=Path("model-bundle"), type=Path)
    ap.add_argument("--target", default="sens_98", choices=["sens_95", "sens_98"])
    ap.add_argument("--title", default="")
    ap.add_argument("--md", type=Path)
    a = ap.parse_args()
    labels, ca, cb, thr = load(a.bundle)
    triage = json.loads((a.bundle / "triage.json").read_text(encoding="utf-8"))
    d = np.load(a.npz, allow_pickle=False)
    y = d["labels"].astype(np.float32)
    p = (1.0 / (1.0 + np.exp(-(d["logits"].astype(np.float32) * ca + cb)))).astype(np.float64)
    old, new = risks(p, labels, thr, triage, a.target)
    n = len(p)
    path = [i for i, nm in enumerate(labels) if nm not in NON_PATHOLOGY and (y[:, i] == 1).any()]
    crit = [labels.index(c) for c in CRITICAL if (y[:, labels.index(c)] == 1).any()]
    abnormal = (y[:, path] == 1).any(axis=1)
    critical_pos = (y[:, crit] == 1).any(axis=1) if crit else np.zeros(n, bool)
    names = ["першочергово", "переглянути", "можна відкласти"]

    def share(r: np.ndarray, k: int, mask: np.ndarray | None = None) -> str:
        m = np.ones(n, bool) if mask is None else mask
        c = int(((r == k) & m).sum())
        return f"{c} ({100 * c / max(1, int(m.sum())):.1f} %)"

    rows = [
        f"### {a.title or a.npz.name}: ризик до і після ({n} знімків, ціль сортування {a.target})",
        "",
        "| Група | До | Після |",
        "|---|---:|---:|",
    ]
    for k, nm in enumerate(names):
        rows.append(f"| {nm} — усі знімки | {share(old, k)} | {share(new, k)} |")
    rows += [
        f"| **пропуски**: знімки з патологією (n={int(abnormal.sum())}) у «можна відкласти» "
        f"| {share(old, 2, abnormal)} | {share(new, 2, abnormal)} |",
        f"| знімки з критичним станом (n={int(critical_pos.sum())}) у «можна відкласти» "
        f"| {share(old, 2, critical_pos)} | {share(new, 2, critical_pos)} |",
        f"| знімки з критичним станом у «першочергово» "
        f"| {share(old, 0, critical_pos)} | {share(new, 0, critical_pos)} |",
        f"| знімки з патологією у «першочергово» | {share(old, 0, abnormal)} | {share(new, 0, abnormal)} |",
        f"| знімки без патології (n={int((~abnormal).sum())}) у «першочергово» "
        f"| {share(old, 0, ~abnormal)} | {share(new, 0, ~abnormal)} |",
        "",
        f"Критичні стани з мітками в наборі: {', '.join(labels[i] for i in crit) or '—'}. Патологія — будь-який з "
        f"{len(path)} станів (без «Без патологій» і пристроїв) з міткою 1.",
    ]
    text = "\n".join(rows)
    print(text)
    if a.md:
        a.md.write_text(text + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
