"""Gemeinsame Schnittstelle aller Bundesland-Adapter.

Alle Koordinaten in EPSG:25832 (Meter), Höhen in m ü. NHN (DHHN2016).
Jeder Adapter liefert nur echte Daten aus amtlichen Diensten. Fällt ein Dienst
aus, wird eine SourceError geworfen, nie werden Ersatzdaten erzeugt.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from shapely.geometry import MultiPolygon, Polygon

BBox = tuple[float, float, float, float]  # minE, minN, maxE, maxN in EPSG:25832


class SourceError(RuntimeError):
    """Ein Geodienst ist nicht erreichbar oder liefert Unbrauchbares."""

    def __init__(self, source: str, message: str):
        super().__init__(f"{source}: {message}")
        self.source = source
        self.message = message


@dataclass
class SourceInfo:
    key: str               # z. B. "alkis", "lod2", "dgm1", "dop"
    title: str             # Anzeige-Name
    provider: str          # z. B. "Geobasis NRW"
    url: str               # tatsächlich abgefragte Basis-URL
    license: str           # Lizenzkürzel und URL
    attribution: str       # Quellenvermerk für App und Exporte
    fetched_at: datetime = field(default_factory=datetime.now)


@dataclass
class Parcel:
    id: str
    gemarkung: str
    flur: str
    nummer: str            # "590" oder "134/15"
    area_official: float | None
    lage: str
    geometry: Polygon | MultiPolygon


@dataclass
class Footprint:
    id: str
    function: str
    address: str
    geometry: Polygon | MultiPolygon


@dataclass
class Surface:
    kind: str                       # "roof" | "wall" | "ground" | "closure"
    rings: list[list[tuple[float, float, float]]]   # erster Ring außen


@dataclass
class Building3D:
    id: str
    alkis_ref: str | None           # Verweis auf ALKIS-Gebäude, falls vorhanden
    roof_type: str | None           # AdV-Code Dachform, z. B. "3100" Satteldach
    measured_height: float | None
    roof_height_source: str | None  # AdV datenquelleDachhoehe
    roof_needs_check: bool          # True = Dachhöhe aus abweichender Quelle
    surfaces: list[Surface]

    @property
    def z_min(self) -> float:
        return min(p[2] for s in self.surfaces for r in s.rings for p in r)

    @property
    def z_max(self) -> float:
        return max(p[2] for s in self.surfaces for r in s.rings for p in r)


@dataclass
class Terrain:
    """Regelmäßiges Höhenraster, Zeile 0 = Norden."""
    origin_e: float      # linke Kante
    origin_n: float      # obere Kante
    cell: float          # Rasterweite in m
    heights: "numpy.ndarray"  # noqa: F821  (rows, cols), NaN = keine Daten

    @property
    def z_min(self) -> float:
        import numpy as np
        return float(np.nanmin(self.heights))

    @property
    def z_max(self) -> float:
        import numpy as np
        return float(np.nanmax(self.heights))


class StateAdapter(Protocol):
    """Schnittstelle, die jedes Bundesland umsetzt."""

    code: str           # "NW", "RP"
    name: str           # "Nordrhein-Westfalen"

    def parcels(self, bbox: BBox) -> list[Parcel]: ...
    def footprints(self, bbox: BBox) -> list[Footprint]: ...
    def landuse(self, bbox: BBox) -> list: ...           # ALKIS tatsächliche Nutzung
    def buildings_3d(self, bbox: BBox) -> list[Building3D]: ...
    def terrain(self, bbox: BBox) -> Terrain: ...
    def dop_wms(self) -> dict: ...          # url, layer, version, attribution
    def sources(self) -> list[SourceInfo]: ...
