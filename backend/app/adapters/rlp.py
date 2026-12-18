"""Adapter Rheinland-Pfalz (LVermGeo RLP)."""
from __future__ import annotations

import re

from ..cache import cached_get
from .base import BBox, Building3D, SourceError, SourceInfo, Terrain
from .common import (parse_landuse, buildings_from_citygml, km_tiles, parse_footprint, parse_parcel,
                     terrain_from_tiles, wfs_get_all)

# "WFS RP ALKIS Vereinfacht" (Geoportal-Registry 519) verweist auf diesen Dienst.
ALKIS_WFS = "https://geo5.service24.rlp.de/wfs/alkis_rp.fcgi"
# Open-Data-Kacheln laut Kartenviewer geoshop.rlp.de (products/dgm1.json, geb3dlo.json)
DGM1_DIR = "https://geobasis-rlp.de/data/dgm1/current/tif/"
LOD2_DIR = "https://geobasis-rlp.de/data/geb3dlo/current/gml/"
DOP_WMS = "https://geo4.service24.rlp.de/wms/rp_dop20.fcgi"

LICENSE = "Datenlizenz Deutschland – Namensnennung – Version 2.0 (dl-de/by-2-0), https://www.govdata.de/dl-de/by-2-0"


def attribution(year: int | None = None) -> str:
    from datetime import date
    return f"©GeoBasis-DE / LVermGeoRP ({year or date.today().year}), dl-de/by-2-0, http://www.lvermgeo.rlp.de [Daten bearbeitet]"


class RLPAdapter:
    code = "RP"
    name = "Rheinland-Pfalz"

    def parcels(self, bbox: BBox):
        return [parse_parcel(m) for m in wfs_get_all(ALKIS_WFS, "ave:Flurstueck", bbox, "ALKIS RLP")]

    def landuse(self, bbox: BBox):
        return [parse_landuse(m) for m in wfs_get_all(ALKIS_WFS, "ave:Nutzung", bbox, "ALKIS RLP")]

    def footprints(self, bbox: BBox):
        return [parse_footprint(m) for m in wfs_get_all(ALKIS_WFS, "ave:GebaeudeBauwerk", bbox, "ALKIS RLP")]

    def buildings_3d(self, bbox: BBox) -> list[Building3D]:
        out = []
        for e, n in km_tiles(bbox, size_km=2):
            url = f"{LOD2_DIR}LoD2_32_{e}_{n}_2_RP.gml"
            try:
                path = cached_get(url, max_age_days=None)
            except Exception as ex:  # noqa: BLE001
                raise SourceError("LoD2 RLP", f"Kachel {e}_{n} nicht abrufbar ({ex})") from ex
            out += buildings_from_citygml(path, bbox)
        return out

    def terrain(self, bbox: BBox) -> Terrain:
        try:
            listing = cached_get(DGM1_DIR, max_age_days=7).read_text(errors="ignore")
            names = set(re.findall(r"dgm1_32_\d{3}_\d{4}_1_rp_\d{4}\.tif", listing))
            by_tile = {}
            for nm in sorted(names):            # jüngster Jahrgang gewinnt
                by_tile[nm[:16]] = nm
            paths = [cached_get(DGM1_DIR + by_tile[k], max_age_days=None)
                     for k in (f"dgm1_32_{e}_{n}" for e, n in km_tiles(bbox)) if k in by_tile]
        except Exception as e:  # noqa: BLE001
            raise SourceError("DGM1 RLP", f"Abruf fehlgeschlagen ({e})") from e
        return terrain_from_tiles(paths, bbox, "DGM1 RLP")

    def dop_wms(self) -> dict:
        return {"url": DOP_WMS, "layer": "rp_dop20", "version": "1.3.0", "attribution": attribution()}

    def sources(self) -> list[SourceInfo]:
        a = attribution()
        return [
            SourceInfo("alkis", "ALKIS vereinfacht (Flurstücke, Gebäude)", "LVermGeo RLP", ALKIS_WFS, LICENSE, a),
            SourceInfo("lod2", "3D-Gebäudemodell LoD2", "LVermGeo RLP", LOD2_DIR, LICENSE, a),
            SourceInfo("dgm1", "Digitales Geländemodell DGM1", "LVermGeo RLP", DGM1_DIR, LICENSE, a),
            SourceInfo("dop", "Digitale Orthophotos DOP20 (WMS)", "LVermGeo RLP", DOP_WMS, LICENSE, a),
        ]
