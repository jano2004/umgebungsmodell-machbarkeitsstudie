"""Adapter Nordrhein-Westfalen (Geobasis NRW)."""
from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor

import httpx

from pyproj import Transformer

from ..cache import cached_get, known_failure, remember_failure
from .base import BBox, Building3D, SourceError, SourceInfo, Surface, Terrain
from .common import (parse_landuse, ROOF_SOURCE_OK, km_tiles, parse_footprint, parse_parcel,
                     terrain_from_tiles, wfs_get_all)

ALKIS_WFS = "https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht"
LOD2_API = "https://ogc-api.nrw.de/3dg/v1/collections/building/items"
DGM1_DIR = "https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/"
DOP_WMS = "https://www.wms.nrw.de/geobasis/wms_nw_dop"

LICENSE = "Datenlizenz Deutschland – Zero – Version 2.0 (dl-de/zero-2-0), https://www.govdata.de/dl-de/zero-2-0"
ATTRIBUTION = "© Geobasis NRW"

SURF = {"RoofSurface": "roof", "WallSurface": "wall", "GroundSurface": "ground",
        "ClosureSurface": "closure", "OuterCeilingSurface": "roof", "OuterFloorSurface": "ground"}


class NRWAdapter:
    code = "NW"
    name = "Nordrhein-Westfalen"

    def __init__(self):
        # Die OGC API liefert Lage in CRS84 (Länge/Breite). Die Höhen sind
        # laut Abgleich mit dem DGM1 Normalhöhen (DHHN2016) und bleiben unverändert.
        self._to_utm = Transformer.from_crs("OGC:CRS84", "EPSG:25832", always_xy=True)
        self._to_ll = Transformer.from_crs("EPSG:25832", "OGC:CRS84", always_xy=True)

    # -------------------------------------------------------------- ALKIS
    def parcels(self, bbox: BBox):
        return [parse_parcel(m) for m in wfs_get_all(ALKIS_WFS, "ave:Flurstueck", bbox, "ALKIS NRW")]

    def landuse(self, bbox: BBox):
        return [parse_landuse(m) for m in wfs_get_all(ALKIS_WFS, "ave:Nutzung", bbox, "ALKIS NRW")]

    def footprints(self, bbox: BBox):
        return [parse_footprint(m) for m in wfs_get_all(ALKIS_WFS, "ave:GebaeudeBauwerk", bbox, "ALKIS NRW")]

    # -------------------------------------------------------------- LoD2
    def buildings_3d(self, bbox: BBox) -> list[Building3D]:
        lon0, lat0 = self._to_ll.transform(bbox[0], bbox[1])
        lon1, lat1 = self._to_ll.transform(bbox[2], bbox[3])
        b = f"{lon0:.7f},{lat0:.7f},{lon1:.7f},{lat1:.7f}"
        self.warnings: list[str] = []
        objs: dict = {}
        skipped = 0
        self._verts, self._tf = [], {"scale": [1, 1, 1], "translate": [0, 0, 0]}

        def page(o: int, n: int) -> tuple[dict, int] | None:
            """Eine Seite holen. None, wenn der Dienst sie nicht liefert (400 oder abgebrochene Antwort)."""
            params = {"f": "cityjson", "bbox": b, "limit": n, "offset": o}
            if known_failure(LOD2_API, params):
                return None
            try:
                d = json.loads(cached_get(LOD2_API, params, json_check=True, attempts=1).read_text())
            except httpx.HTTPStatusError as e:
                if e.response.status_code != 400:
                    raise
                remember_failure(LOD2_API, params)
                return None
            except ValueError:
                remember_failure(LOD2_API, params)
                return None
            cnt = sum(1 for v in d.get("CityObjects", {}).values() if not v.get("parents"))
            return d, cnt

        def take(o: int, n: int, r=None) -> int:
            """Holt n Gebäude ab Versatz o. Scheitert der Dienst an einer Seite, wird sie in
            kleinere Seiten geteilt (parallel abgerufen), bis das fehlerhafte Gebäude
            eingegrenzt ist; es wird übersprungen."""
            nonlocal skipped
            if r is None:
                r = page(o, n)
            if r is not None:
                d, cnt = r
                self._merge(objs, d)
                return cnt
            if n == 1:
                skipped += 1
                return 1
            sub = max(1, n // 8)
            offs = list(range(o, o + n, sub))
            with ThreadPoolExecutor(max_workers=8) as ex:
                results = list(ex.map(lambda x: page(x, min(sub, o + n - x)), offs))
            total = 0
            for x, rr in zip(offs, results):
                m = min(sub, o + n - x)
                c = take(x, m, rr) if rr is not None or m > 1 else take(x, m, None)
                total += c
                if c < m:
                    break
            return total

        try:
            o, n = 0, 128
            while True:
                c = take(o, n)
                if c < n:
                    break
                o += n
        except SourceError:
            raise
        except Exception as e:  # noqa: BLE001
            raise SourceError("LoD2 NRW", f"Abruf fehlgeschlagen ({e})") from e
        if skipped:
            self.warnings.append(f"{skipped} Gebäude liefert der LoD2-Dienst NRW fehlerhaft, sie fehlen im 3D-Modell.")
        return self._parse_cityjson({"type": "CityJSON", "CityObjects": objs, "vertices": self._verts, "transform": self._tf})

    def _merge(self, objs: dict, d: dict) -> None:
        """CityJSON-Seiten zusammenführen: Eckpunkte auf ein gemeinsames Feld umrechnen."""
        tf = d.get("transform", {"scale": [1, 1, 1], "translate": [0, 0, 0]})
        sc, tr = tf["scale"], tf["translate"]
        base = len(self._verts)
        self._verts += [[v[0] * sc[0] + tr[0], v[1] * sc[1] + tr[1], v[2] * sc[2] + tr[2]] for v in d.get("vertices", [])]

        def shift(x):
            return [shift(y) for y in x] if isinstance(x, list) else x + base
        for k, v in d.get("CityObjects", {}).items():
            v = dict(v)
            if "geometry" in v:
                v["geometry"] = [dict(g, boundaries=shift(g["boundaries"])) for g in v["geometry"]]
            objs[k] = v

    def _parse_cityjson(self, d: dict) -> list[Building3D]:
        s, t = d["transform"]["scale"], d["transform"]["translate"]
        verts = []
        for x, y, z in d["vertices"]:
            e, n = self._to_utm.transform(x * s[0] + t[0], y * s[1] + t[1])
            verts.append((e, n, z * s[2] + t[2]))
        objs = d["CityObjects"]
        res = []
        for oid, o in objs.items():
            if o.get("type") != "Building":
                continue
            parts = [o] + [objs[c] for c in o.get("children", []) if c in objs]
            surfaces = []
            for p in parts:
                for g in p.get("geometry", []):
                    surfaces += _surfaces(g, verts)
            if not surfaces:
                continue
            a = o.get("attributes", {})
            refs = a.get("externalReferences") or []
            src = a.get("datenquelleDachhoehe")
            res.append(Building3D(
                id=oid, alkis_ref=refs[0]["name"] if refs else None,
                roof_type=a.get("roofType"), measured_height=a.get("measuredHeight"),
                roof_height_source=src, roof_needs_check=src not in ROOF_SOURCE_OK,
                surfaces=surfaces))
        return res

    # -------------------------------------------------------------- DGM1
    def _dgm_index(self) -> dict[str, str]:
        idx = json.loads(cached_get(DGM1_DIR + "index.json", max_age_days=7, json_check=True).read_text())
        return {f["name"][:16]: f["name"] for ds in idx["datasets"] for f in ds["files"]}

    def terrain(self, bbox: BBox) -> Terrain:
        try:
            index = self._dgm_index()
            paths = []
            for e, n in km_tiles(bbox):
                name = index.get(f"dgm1_32_{e}_{n}")
                if name:
                    paths.append(cached_get(DGM1_DIR + name, max_age_days=None))
        except SourceError:
            raise
        except Exception as e:  # noqa: BLE001
            raise SourceError("DGM1 NRW", f"Abruf fehlgeschlagen ({e})") from e
        return terrain_from_tiles(paths, bbox, "DGM1 NRW")

    # -------------------------------------------------------------- Luftbild
    def dop_wms(self) -> dict:
        return {"url": DOP_WMS, "layer": "nw_dop_rgb", "version": "1.3.0", "attribution": ATTRIBUTION}

    def sources(self) -> list[SourceInfo]:
        return [
            SourceInfo("alkis", "ALKIS vereinfacht (Flurstücke, Gebäude)", "Geobasis NRW", ALKIS_WFS, LICENSE, ATTRIBUTION),
            SourceInfo("lod2", "3D-Gebäudemodell LoD2", "Geobasis NRW", LOD2_API, LICENSE, ATTRIBUTION),
            SourceInfo("dgm1", "Digitales Geländemodell DGM1", "Geobasis NRW", DGM1_DIR, LICENSE, ATTRIBUTION),
            SourceInfo("dop", "Digitale Orthophotos (WMS)", "Geobasis NRW", DOP_WMS, LICENSE, ATTRIBUTION),
        ]


def _surfaces(g: dict, verts) -> list[Surface]:
    out = []
    sem = g.get("semantics") or {}
    kinds = [SURF.get(s.get("type"), "wall") for s in sem.get("surfaces", [])]
    if g["type"] == "Solid":
        shells, values = g["boundaries"], sem.get("values") or [[None] * len(b) for b in g["boundaries"]]
    elif g["type"] == "MultiSurface" or g["type"] == "CompositeSurface":
        shells, values = [g["boundaries"]], [sem.get("values") or [None] * len(g["boundaries"])]
    else:
        return out
    for shell, vals in zip(shells, values):
        for face, v in zip(shell, vals):
            rings = [[verts[i] for i in ring] for ring in face]
            out.append(Surface(kinds[v] if v is not None and v < len(kinds) else "wall", rings))
    return out
