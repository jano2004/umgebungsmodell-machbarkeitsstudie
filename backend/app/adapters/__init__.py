"""Zentrale Registrierung der Bundesland-Adapter.

Ein neues Land wird ergänzt, indem ein Adapter mit der Schnittstelle aus
base.StateAdapter geschrieben und hier eingetragen wird.
"""
from .base import SourceError, StateAdapter
from .nrw import NRWAdapter
from .rlp import RLPAdapter

ADAPTERS: dict[str, type] = {"NW": NRWAdapter, "RP": RLPAdapter}

# ISO 3166-2 (Nominatim) -> Adapter-Code
ISO_TO_CODE = {"DE-NW": "NW", "DE-RP": "RP"}


def adapter_for(code: str) -> StateAdapter:
    if code not in ADAPTERS:
        raise SourceError("Länderauswahl", f"Für {code} gibt es noch keinen Adapter.")
    return ADAPTERS[code]()
