"""Adresssuche über Nominatim (OpenStreetMap, ODbL, ohne Schlüssel).

Der Geokodierungsdienst des BKG verlangt eine Zugangskennung und scheidet
daher aus. Nominatim erlaubt höchstens eine Anfrage pro Sekunde, Ergebnisse
werden zwischengespeichert.
"""
from __future__ import annotations

import json
from dataclasses import dataclass

from pyproj import Transformer

from .adapters.base import SourceError
from .cache import cached_get

URL = "https://nominatim.openstreetmap.org/search"
ATTRIBUTION = "Adresssuche: © OpenStreetMap-Mitwirkende, ODbL 1.0"
_t = Transformer.from_crs("EPSG:4326", "EPSG:25832", always_xy=True)


@dataclass
class GeocodeResult:
    label: str
    lon: float
    lat: float
    e: float
    n: float
    state_iso: str | None


def geocode(query: str) -> GeocodeResult:
    params = {"q": query, "format": "json", "limit": 1, "addressdetails": 1, "countrycodes": "de"}
    try:
        data = json.loads(cached_get(URL, params, max_age_days=90).read_text())
    except Exception as e:  # noqa: BLE001
        raise SourceError("Adresssuche", f"Dienst nicht erreichbar ({e})") from e
    if not data:
        raise SourceError("Adresssuche", f"Keine Adresse gefunden für „{query}“")
    d = data[0]
    lon, lat = float(d["lon"]), float(d["lat"])
    e, n = _t.transform(lon, lat)
    return GeocodeResult(d["display_name"], lon, lat, e, n, d.get("address", {}).get("ISO3166-2-lvl4"))
