"""„Grundstück aufnehmen“: Adresse oder Koordinate -> Flurstück aus ALKIS -> Projekt."""
from __future__ import annotations

import re

from pyproj import Transformer
from shapely.geometry import Point, mapping

from .adapters import ADAPTERS, ISO_TO_CODE, adapter_for
from .adapters.base import Parcel, SourceError
from .geocode import geocode

_to_ll = Transformer.from_crs("EPSG:25832", "EPSG:4326", always_xy=True)
SEARCH_RADIUS = 400   # m, Suche nach angegebenem Flurstück um den Punkt


def _norm(s: str) -> str:
    return re.sub(r"\s+", "", (s or "").lower())


def _norm_nr(s: str) -> str:
    s = _norm(s).replace("flurstück", "").replace("nr.", "")
    z, _, n = s.partition("/")
    return f"{z.lstrip('0')}/{n.lstrip('0')}" if n else z.lstrip("0")


def _state_at(e: float, n: float) -> str:
    """Bundesland für eine Koordinate: das Land, dessen ALKIS dort ein Flurstück hat."""
    bb = (e - 5, n - 5, e + 5, n + 5)
    for code in ADAPTERS:
        try:
            if any(p.geometry is not None and p.geometry.contains(Point(e, n)) for p in adapter_for(code).parcels(bb)):
                return code
        except SourceError:
            continue
    raise SourceError("Länderauswahl", "An dieser Koordinate wurde in keinem unterstützten Land ein Flurstück gefunden.")


def intake(req: dict, umgriff: float = 300.0) -> dict:
    """Ermittelt Lage und Flurstück. Gibt die Felder für db.create_project zurück."""
    if req.get("modus") == "koordinate":
        e, n = float(req["e"]), float(req["n"])
        code = _state_at(e, n)
        adresse = ""
    else:
        q = ", ".join(x for x in (f"{req.get('strasse', '')} {req.get('hausnummer', '')}".strip(), req.get("ort", "")) if x)
        if not q:
            raise SourceError("Adresssuche", "Bitte Straße, Hausnummer und Ort angeben.")
        g = geocode(q)
        code = ISO_TO_CODE.get(g.state_iso or "")
        if not code:
            raise SourceError("Länderauswahl", f"Für {g.state_iso or 'dieses Land'} gibt es noch keinen Adapter (bisher NRW und RLP).")
        e, n, adresse = g.e, g.n, g.label

    ad = adapter_for(code)
    pt = Point(e, n)
    want = (req.get("gemarkung") or "", req.get("flur") or "", req.get("flurstueck") or "")
    parcel: Parcel | None = None
    if want[2]:
        r = SEARCH_RADIUS
        cands = ad.parcels((e - r, n - r, e + r, n + r))
        for p in cands:
            if _norm_nr(p.nummer) == _norm_nr(want[2]) \
                    and (not want[1] or p.flur.lstrip("0") == want[1].strip().lstrip("0")) \
                    and (not want[0] or _norm(want[0]) in _norm(p.gemarkung)):
                parcel = p
                break
        if parcel is None:
            raise SourceError("ALKIS", f"Flurstück {want[2]} (Flur {want[1] or '?'}, {want[0] or 'Gemarkung ?'}) "
                                       f"wurde im Umkreis von {r} m um den Punkt nicht gefunden.")
    else:
        cands = ad.parcels((e - 5, n - 5, e + 5, n + 5))
        parcel = next((p for p in cands if p.geometry is not None and p.geometry.contains(pt)), None)
        if parcel is None and cands:
            parcel = min(cands, key=lambda p: p.geometry.distance(pt))
        if parcel is None:
            raise SourceError("ALKIS", "Am gefundenen Punkt liegt kein Flurstück.")

    c = parcel.geometry.centroid
    h = umgriff / 2
    bbox = [round(c.x - h), round(c.y - h), round(c.x + h), round(c.y + h)]
    lon, lat = _to_ll.transform(c.x, c.y)
    bezeichnung = (req.get("bezeichnung") or "").strip() or parcel.lage or \
        f"{parcel.gemarkung}, Flur {parcel.flur}, Flurstück {parcel.nummer}"
    return {
        "bezeichnung": bezeichnung,
        "bauaufgabe": (req.get("bauaufgabe") or "").strip(),
        "adresse": adresse,
        "bundesland": code,
        "gemarkung": parcel.gemarkung, "flur": parcel.flur, "flurstueck": parcel.nummer,
        "data": {
            "punkt": [round(e, 2), round(n, 2)],
            "zentrum_wgs84": [round(lon, 7), round(lat, 7)],
            "umgriff": bbox,
            "nullpunkt": {"E": round(c.x / 10) * 10, "N": round(c.y / 10) * 10, "H": None},
            "grundstueck": {"id": parcel.id, "lage": parcel.lage, "flaeche_amtlich": parcel.area_official,
                            "flaeche_geometrie": round(parcel.geometry.area, 1),
                            "geometrie": mapping(parcel.geometry)},
        },
    }
