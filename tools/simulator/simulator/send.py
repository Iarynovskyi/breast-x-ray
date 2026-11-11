"""DICOM C-STORE (pynetdicom), як від апарата: окрема асоціація на кожне дослідження."""

from __future__ import annotations

import logging

from pydicom.dataset import Dataset
from pydicom.uid import ExplicitVRLittleEndian, ImplicitVRLittleEndian
from pynetdicom import AE
from pynetdicom.sop_class import DigitalXRayImageStorageForPresentation, Verification

log = logging.getLogger("simulator")


class StoreError(RuntimeError):
    pass


def make_ae(calling_aet: str) -> AE:
    ae = AE(ae_title=calling_aet)
    ae.add_requested_context(DigitalXRayImageStorageForPresentation, [ExplicitVRLittleEndian, ImplicitVRLittleEndian])
    ae.add_requested_context(Verification)
    ae.acse_timeout = ae.dimse_timeout = ae.network_timeout = 30
    return ae


def echo(ae: AE, host: str, port: int, called_aet: str) -> None:
    assoc = ae.associate(host, port, ae_title=called_aet)
    if not assoc.is_established:
        raise StoreError(f"Не вдалося під'єднатися до {called_aet}@{host}:{port}")
    try:
        status = assoc.send_c_echo()
        if not status or status.Status != 0x0000:
            raise StoreError(f"C-ECHO: статус {getattr(status, 'Status', None)}")
    finally:
        assoc.release()


def store(ae: AE, ds: Dataset, host: str, port: int, called_aet: str) -> None:
    assoc = ae.associate(host, port, ae_title=called_aet)
    if not assoc.is_established:
        raise StoreError(f"Не вдалося під'єднатися до {called_aet}@{host}:{port}")
    try:
        status = assoc.send_c_store(ds)
        code = getattr(status, "Status", None)
        if code is None:
            raise StoreError("C-STORE: немає відповіді (таймаут або розрив з'єднання)")
        if code != 0x0000:
            raise StoreError(f"C-STORE: статус 0x{code:04X}")
    finally:
        assoc.release()
