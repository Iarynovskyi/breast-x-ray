"""Очікувані відповіді «v2» для синтетичних входів (tests/synthetic.py) -> tests/golden_v2/.

Входи без даних пацієнтів і генеруються детерміновано, тож у репо лежать лише JSON-відповіді.
Перегенеровувати лише після свідомої зміни поведінки (guard, пороги, пакет моделі) і переглядати diff.

    cd services/inference
    .venv\\Scripts\\python -X utf8 scripts/make_golden_v2.py
"""

from __future__ import annotations

import json
import os
import sys
import warnings
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from inference import __version__, guard  # noqa: E402
from inference.config import Settings  # noqa: E402
from inference.service import InferenceService  # noqa: E402
from tests import synthetic  # noqa: E402

OUT = ROOT / "tests" / "golden_v2"


def main() -> int:
    warnings.filterwarnings("ignore", category=FutureWarning)  # torch.jit.load deprecated
    os.environ.setdefault("TRIAGE_TARGET", "0.95")  # еталони записані з 0.95; за замовчуванням сервісу — 0.98
    s = Settings.from_env()
    if (s.device, s.threshold_method, s.triage_target) != ("cpu", "f1", "0.95"):
        print("Еталони v2 пишуться з DEVICE=cpu, THRESHOLD_METHOD=f1, TRIAGE_TARGET=0.95", file=sys.stderr)
        return 1
    svc = InferenceService(s)
    OUT.mkdir(parents=True, exist_ok=True)
    items = []
    for cid, (why, _) in synthetic.CASES.items():
        res = svc.analyze(synthetic.png_bytes(cid))
        (OUT / f"{cid}.json").write_text(json.dumps(res, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        items.append({"id": cid, "why": why, "codes": [w["code"] for w in res["input_warnings"]]})
        print(f"{cid:<24} unreliable={res['unreliable']!s:<5} {[w['code'] for w in res['input_warnings']]}")
    card = svc.bundle.card
    manifest = {
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "service_version": __version__,
        "input_guard_version": guard.GUARD_VERSION,
        "settings": {"device": "cpu", "threshold_method": "f1", "triage_target": 0.95, "backend": s.classifier_backend},
        "bundle": {"classifier_run": card["classifier"]["run"], "created_at": card["created_at"]},
        "items": items,
        "note": "синтетика без даних пацієнтів; synthetic_gray і synthetic_rot_noise — ті самі входи, що в еталонах "
        "етапу A (v1), відповіді змінено guard v2",
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
