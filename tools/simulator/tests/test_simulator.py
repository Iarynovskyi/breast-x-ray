from __future__ import annotations

import io
import json
from datetime import datetime

import numpy as np
import pydicom
import pytest
from PIL import Image
from pynetdicom import AE, evt
from pynetdicom.sop_class import DigitalXRayImageStorageForPresentation, Verification

from simulator import cli as cli_module
from simulator.build import build, load_gray, sim_patient_id, to_bytes
from simulator.cli import backdate_days, main, parse_rate
from simulator.source import select
from simulator.truth import default_truth_file

HEADER = (
    "Image Index,Finding Labels,Follow-up #,Patient ID,Patient Age,Patient Gender,View Position,"
    "OriginalImage[Width,Height],OriginalImagePixelSpacing[x,y],\n"
)


@pytest.fixture(autouse=True)
def truth_in_tmp(tmp_path, monkeypatch):
    path = tmp_path / "truth" / "nih_truth.jsonl"
    monkeypatch.setattr(cli_module, "default_truth_file", lambda: path)
    return path


@pytest.fixture
def nih_like(tmp_path):
    img_dir = tmp_path / "images_001" / "images"
    img_dir.mkdir(parents=True)
    rows = []
    rng = np.random.default_rng(0)
    plan = {"1": 3, "2": 1, "3": 2, "4": 1, "5": 2}
    for pid, n in plan.items():
        for k in range(n):
            name = f"{int(pid):08d}_{k:03d}.png"
            Image.fromarray(rng.integers(0, 256, (40, 32), dtype=np.uint8)).save(img_dir / name)
            view = "AP" if pid == "3" else "PA"
            labels = "Effusion|Infiltration" if (pid, k) == ("1", 1) else "No Finding"
            rows.append(f"{name},{labels},{k},{pid},50,M,{view},32,40,0.143,0.139\n")
    (tmp_path / "Data_Entry_2017.csv").write_text(HEADER + "".join(rows), encoding="utf-8")
    return tmp_path


def test_parse_rate():
    assert parse_rate("10s") == 10 and parse_rate("500ms") == 0.5 and parse_rate("2m") == 120 and parse_rate("3") == 3


def test_select_followups_interleaves_patients(nih_like):
    shots = select(nih_like, count=5, followups=True, per_patient=2, seed=1)
    assert len(shots) == 5
    keys = [s.patient_key for s in shots]
    assert all(k in ("1", "3", "5") for k in keys)
    assert [s.followup for s in shots] == [0, 0, 0, 1, 1]
    assert len(set(keys[:3])) == 3 and keys[3:] == keys[:2]


def test_select_singles_one_per_patient(nih_like):
    shots = select(nih_like, count=10, followups=False, per_patient=2, seed=1)
    assert len(shots) == 5 and len({s.patient_key for s in shots}) == 5
    assert {s.view for s in shots} == {"PA", "AP"}


def test_select_is_deterministic(nih_like):
    a = select(nih_like, 4, True, 2, seed=7)
    b = select(nih_like, 4, True, 2, seed=7)
    assert a == b


def test_select_without_csv(tmp_path):
    for i in range(3):
        Image.fromarray(np.full((8, 8), i * 50, np.uint8)).save(tmp_path / f"x{i}.jpg")
    shots = select(tmp_path, 5, followups=False, per_patient=2, seed=0)
    assert len(shots) == 3 and all(s.view == "PA" for s in shots)
    with pytest.raises(SystemExit):
        select(tmp_path, 5, followups=True, per_patient=2, seed=0)


def test_sim_patient_id():
    assert sim_patient_id("1") == "SIM-00001"
    assert sim_patient_id("abc.png") == sim_patient_id("abc.png") and sim_patient_id("abc.png").startswith("SIM-F")


@pytest.mark.parametrize("bits", [8, 16])
def test_build_dicom(bits):
    px = np.random.default_rng(1).integers(0, 256, (50, 40), dtype=np.uint8)
    ds = build(
        px, patient_id="SIM-00042", view="AP", spacing=(0.14, 0.15), bits=bits, now=datetime(2026, 11, 11, 9, 30)
    )
    back = pydicom.dcmread(io.BytesIO(to_bytes(ds)))
    assert back.Modality == "DX" and back.PhotometricInterpretation == "MONOCHROME2"
    assert back.PatientID == "SIM-00042" and str(back.PatientName) == "ANON^SIM"
    assert back.ViewPosition == "AP" and back.StudyDate == "20261111" and back.StudyTime == "093000"
    assert back.BitsStored == bits
    expected = px if bits == 8 else px.astype(np.uint16) * 257
    assert (back.pixel_array == expected).all()
    assert back.file_meta.TransferSyntaxUID == pydicom.uid.ExplicitVRLittleEndian


def test_new_uids_every_time():
    px = np.zeros((4, 4), np.uint8)
    a, b = build(px, patient_id="SIM-1"), build(px, patient_id="SIM-1")
    assert a.StudyInstanceUID != b.StudyInstanceUID and a.SOPInstanceUID != b.SOPInstanceUID


def test_load_gray_rgba(tmp_path):
    rgba = np.zeros((6, 5, 4), np.uint8)
    rgba[..., :3] = 100
    rgba[..., 3] = 255
    Image.fromarray(rgba, "RGBA").save(tmp_path / "a.png")
    g = load_gray(tmp_path / "a.png")
    assert g.shape == (6, 5) and (g == 100).all()


@pytest.fixture
def scp():
    received: list[pydicom.Dataset] = []

    def on_store(event):
        ds = event.dataset
        ds.file_meta = event.file_meta
        received.append(ds)
        return 0x0000

    ae = AE(ae_title="MEDISCAN")
    ae.add_supported_context(DigitalXRayImageStorageForPresentation)
    ae.add_supported_context(Verification)
    server = ae.start_server(("127.0.0.1", 0), block=False, evt_handlers=[(evt.EVT_C_STORE, on_store)])
    port = server.server_address[1]
    yield port, received
    server.shutdown()


def test_send_end_to_end(nih_like, scp):
    port, received = scp
    code = main(
        [
            "send",
            "--source",
            str(nih_like),
            "--count",
            "4",
            "--followups",
            "--rate",
            "0",
            "--port",
            str(port),
            "--host",
            "127.0.0.1",
            "--bits",
            "16",
        ]
    )
    assert code == 0
    assert len(received) == 4
    ids = [ds.PatientID for ds in received]
    assert ids[0] == ids[2] and ids[1] == ids[3] and ids[0] != ids[1]
    assert all(ds.Modality == "DX" and ds.BitsStored == 16 for ds in received)
    assert len({ds.StudyInstanceUID for ds in received}) == 4


def test_send_unreachable_node(nih_like):
    assert main(["send", "--source", str(nih_like), "--count", "1", "--rate", "0", "--port", "1"]) == 2


def test_dry_run_no_network(nih_like, tmp_path):
    out = tmp_path / "out"
    assert (
        main(["send", "--source", str(nih_like), "--count", "2", "--rate", "0", "--dry-run", "--save-dir", str(out)])
        == 0
    )
    files = sorted(out.glob("*.dcm"))
    assert len(files) == 2 and pydicom.dcmread(files[0]).Modality == "DX"


def test_backdate_days():
    assert backdate_days(["A", "B", "A", "B"]) == [1, 1, 0, 0]
    assert backdate_days(["A", "B", "C", "A", "B"]) == [1, 1, 0, 0, 0]
    assert backdate_days(["A", "A", "A"]) == [2, 1, 0]
    assert backdate_days(["A", "B"]) == [0, 0]


def _dates(received):
    return [(ds.PatientID, datetime.strptime(ds.StudyDate + ds.StudyTime, "%Y%m%d%H%M%S")) for ds in received]


def test_followups_backdated_by_default(nih_like, scp):
    port, received = scp
    args = ["send", "--source", str(nih_like), "--count", "4", "--followups", "--rate", "0", "--port", str(port)]
    assert main([*args, "--host", "127.0.0.1"]) == 0
    dates = _dates(received)
    first, second = dates[0], dates[2]
    assert first[0] == second[0]
    assert round((second[1] - first[1]).total_seconds() / 86400) == 1
    assert dates[2][1].date() == datetime.now().date()


def test_backdate_can_be_disabled(nih_like, scp):
    port, received = scp
    args = ["send", "--source", str(nih_like), "--count", "4", "--followups", "--no-backdate-followups"]
    assert main([*args, "--rate", "0", "--port", str(port), "--host", "127.0.0.1"]) == 0
    assert {d.date() for _, d in _dates(received)} == {datetime.now().date()}


def test_no_backdate_without_followups(nih_like, scp):
    port, received = scp
    assert (
        main(
            [
                "send",
                "--source",
                str(nih_like),
                "--count",
                "3",
                "--rate",
                "0",
                "--port",
                str(port),
                "--host",
                "127.0.0.1",
            ]
        )
        == 0
    )
    assert {d.date() for _, d in _dates(received)} == {datetime.now().date()}


def test_truth_file_maps_uid_to_nih_labels(nih_like, scp, truth_in_tmp):
    port, received = scp
    args = ["send", "--source", str(nih_like), "--count", "4", "--followups", "--rate", "0", "--port", str(port)]
    assert main([*args, "--host", "127.0.0.1"]) == 0
    rows = [json.loads(line) for line in truth_in_tmp.read_text(encoding="utf-8").splitlines()]
    assert [r["study_instance_uid"] for r in rows] == [str(ds.StudyInstanceUID) for ds in received]
    for r in rows:
        expected = ["Effusion", "Infiltration"] if r["file"] == "00000001_001.png" else ["No Finding"]
        assert r["labels"] == expected
    assert all(set(r) == {"study_instance_uid", "file", "labels", "view", "followup", "sent_at"} for r in rows)
    assert not any("SIM-" in json.dumps(r) or "ANON" in json.dumps(r) for r in rows)


def test_truth_file_can_be_disabled(nih_like, scp, truth_in_tmp):
    port, _ = scp
    args = ["send", "--source", str(nih_like), "--count", "1", "--rate", "0", "--port", str(port)]
    assert main([*args, "--host", "127.0.0.1", "--no-truth"]) == 0
    assert not truth_in_tmp.exists()


def test_default_truth_file_is_in_repo_demo_truth():
    path = default_truth_file()
    assert path is not None and path.parent.name == "demo-truth" and path.name == "nih_truth.jsonl"


def test_select_include_and_exclude_patients(nih_like):
    base = select(nih_like, count=4, followups=True, per_patient=2, seed=1)
    base_patients = list(dict.fromkeys(s.patient_key for s in base))
    others = [p for p in ("1", "3", "5") if p not in base_patients]
    forced = others[0]
    shots = select(
        nih_like,
        count=4,
        followups=True,
        per_patient=2,
        seed=1,
        include_patients=[f"{int(forced):08d}"],
        exclude_patients=[base_patients[0]],
    )
    patients = list(dict.fromkeys(s.patient_key for s in shots))
    assert forced in patients and base_patients[0] not in patients and len(shots) == 4
    assert patients[-1] == forced
    assert [s.patient_key for s in shots] == patients + patients


def test_select_include_unknown_patient_is_ignored(nih_like):
    a = select(nih_like, count=4, followups=True, per_patient=2, seed=1)
    b = select(nih_like, count=4, followups=True, per_patient=2, seed=1, include_patients=["999", "2"])
    assert [s.path for s in a] == [s.path for s in b]
