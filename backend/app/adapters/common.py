"""Bausteine, die mehrere Länder-Adapter teilen."""
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
from lxml import etree
from rasterio.merge import merge
from rasterio.windows import from_bounds

from ..cache import cached_get
from ..geo.gml import child_text, iter_features, local, polygons_2d, polygons_3d
from .base import BBox, Building3D, Footprint, Parcel, SourceError, Surface, Terrain

SRS = "urn:ogc:def:crs:EPSG::25832"

# AdV-Werteart DatenquelleDachhoehe (Produktstandard 3D-Gebäudemodelle).
ROOF_SOURCE_LABELS = {
    "1000": "Laserscanning", "2000": "aus Geschosszahl", "3000": "Standardhöhe",
    "4000": "Photogrammetrie (manuell)", "5000": "Photogrammetrie (automatisch)", "6000": "manuell",
}
# Regelquelle ist Laserscanning. Jede andere oder fehlende Angabe gilt als
# "abweichende Quelle" und wird als "vor Verwendung prüfen" markiert.
ROOF_SOURCE_OK = {"1000"}


# ---------------------------------------------------------------- ALKIS (WFS)

def wfs_get_all(url: str, typename: str, bbox: BBox, source: str, page: int = 1000) -> list:
    """GetFeature mit Paging, gibt alle wfs:member-Kinder als lxml-Elemente."""
    members, start = [], 0
    while True:
        params = {"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
                  "TYPENAMES": typename, "SRSNAME": SRS, "COUNT": page, "STARTINDEX": start,
                  "BBOX": f"{bbox[0]},{bbox[1]},{bbox[2]},{bbox[3]},{SRS}"}
        try:
            path = cached_get(url, params)
            root = etree.parse(str(path)).getroot()
        except Exception as e:  # noqa: BLE001
            raise SourceError(source, f"Abruf fehlgeschlagen ({e})") from e
        if local(root.tag) in ("ExceptionReport", "ServiceExceptionReport"):
            raise SourceError(source, etree.tostring(root, encoding="unicode")[:300])
        batch = [m[0] for m in root if local(m.tag) == "member" and len(m)]
        members += batch
        if len(batch) < page or not root.get("next"):
            return members
        start += page


def parse_parcel(el) -> Parcel:
    zae, nen = child_text(el, "flstnrzae"), child_text(el, "flstnrnen")
    flur = re.sub(r"^Flur\s*", "", child_text(el, "flur"))
    area = child_text(el, "flaeche")
    geom = next((c for c in el if local(c.tag) == "geometrie"), el)
    return Parcel(
        id=child_text(el, "flstkennz") or child_text(el, "oid") or el.get("{http://www.opengis.net/gml/3.2}id", ""),
        gemarkung=child_text(el, "gemarkung"), flur=flur,
        nummer=f"{zae}/{nen}" if nen else zae,
        area_official=float(area.replace(",", ".")) if area else None,
        lage=child_text(el, "lagebeztxt"), geometry=polygons_2d(geom))


def parse_footprint(el) -> Footprint:
    geom = next((c for c in el if local(c.tag) == "geometrie"), el)
    return Footprint(
        id=child_text(el, "oid") or child_text(el, "gid"),
        function=child_text(el, "funktion") or child_text(el, "gebnutzbez"),
        address=child_text(el, "lagebeztxt"), geometry=polygons_2d(geom))


# Nutzungsarten, die als öffentliche Verkehrs-, Grün- oder Wasserfläche gelten
# (Annahme nach ALKIS-Nutzung, nicht nach Eigentum).
PUBLIC_USES = {"Straßenverkehr", "Weg", "Platz", "Bahnverkehr", "Fließgewässer", "Stehendes Gewässer", "Hafenbecken"}


@dataclass
class LandUse:
    id: str
    art: str
    bez: str
    public: bool
    geometry: object


def parse_landuse(el) -> "LandUse":
    art, bez = child_text(el, "nutzart"), child_text(el, "bez")
    geom = next((c for c in el if local(c.tag) == "geometrie"), el)
    public = art in PUBLIC_USES or (art.startswith("Sport") and "grünanlage" in bez.lower())
    return LandUse(child_text(el, "oid"), art, bez, public, polygons_2d(geom))


# ---------------------------------------------------------------- DGM (GeoTIFF-Kacheln)

def km_tiles(bbox: BBox, size_km: int = 1) -> list[tuple[int, int]]:
    """Kachelnummern (E km, N km) der Kacheln, die die bbox berühren."""
    s = size_km * 1000
    e0, n0 = math.floor(bbox[0] / s) * size_km, math.floor(bbox[1] / s) * size_km
    e1, n1 = math.floor((bbox[2] - 1e-6) / s) * size_km, math.floor((bbox[3] - 1e-6) / s) * size_km
    return [(e, n) for e in range(e0, e1 + 1, size_km) for n in range(n0, n1 + 1, size_km)]


def terrain_from_tiles(paths: list[Path], bbox: BBox, source: str) -> Terrain:
    if not paths:
        raise SourceError(source, "keine Geländekachel für den Bereich gefunden")
    srcs = [rasterio.open(p) for p in paths]
    try:
        cell = srcs[0].res[0]
        arr, transform = merge(srcs, bounds=bbox, nodata=np.nan, dtype="float32")
    finally:
        for s in srcs:
            s.close()
    h = arr[0].astype("float64")
    h[h < -1000] = np.nan
    return Terrain(origin_e=transform.c, origin_n=transform.f, cell=cell, heights=h)


# ---------------------------------------------------------------- LoD2 CityGML

SURF = {"RoofSurface": "roof", "WallSurface": "wall", "GroundSurface": "ground",
        "ClosureSurface": "closure", "OuterCeilingSurface": "roof", "OuterFloorSurface": "ground"}


def _attr(el, name: str) -> str | None:
    """Liest gen:stringAttribute name="..." oder direkte Kindelemente."""
    for c in el.iter():
        ln = local(c.tag)
        if ln in ("stringAttribute", "intAttribute", "doubleAttribute") and c.get("name") == name:
            v = next((x for x in c if local(x.tag) == "value"), None)
            return v.text.strip() if v is not None and v.text else None
        if ln == name and c.text and c.text.strip():
            return c.text.strip()
    return None


def buildings_from_citygml(path: Path, bbox: BBox) -> list[Building3D]:
    out = []
    for b in iter_features(path, {"Building"}):
        if b.getparent() is not None and local(b.getparent().tag) == "consistsOfBuildingPart":
            continue
        surfaces: list[Surface] = []
        for s in b.iter():
            kind = SURF.get(local(s.tag))
            if kind:
                for rings in polygons_3d(s):
                    surfaces.append(Surface(kind, rings))
        if not surfaces:
            continue
        xs = [p[0] for s in surfaces for p in s.rings[0]]
        ys = [p[1] for s in surfaces for p in s.rings[0]]
        if max(xs) < bbox[0] or min(xs) > bbox[2] or max(ys) < bbox[1] or min(ys) > bbox[3]:
            continue
        ref = None
        for c in b.iter():
            if local(c.tag) == "externalReference":
                n = next((x for x in c.iter() if local(x.tag) == "name"), None)
                ref = n.text.strip() if n is not None and n.text else None
                break
        mh = _attr(b, "measuredHeight")
        src = _attr(b, "DatenquelleDachhoehe")
        out.append(Building3D(
            id=b.get("{http://www.opengis.net/gml}id") or b.get("{http://www.opengis.net/gml/3.2}id") or "",
            alkis_ref=ref, roof_type=_attr(b, "roofType"),
            measured_height=float(mh) if mh else None,
            roof_height_source=src, roof_needs_check=src not in ROOF_SOURCE_OK,
            surfaces=surfaces))
    return out
