"""FastAPI-Anwendung. Alle Geodienste werden nur von hier aus abgefragt."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import cache
from .adapters import ADAPTERS
from .adapters.base import SourceError
from .geocode import ATTRIBUTION as GEO_ATTR, geocode
from . import geodata
from .intake import intake
from .store import db

app = FastAPI(title="umgebungsmodell-machbarkeitsstudie", version="0.2.0")
db.init()


class IntakeRequest(BaseModel):
    modus: str = "adresse"           # "adresse" | "koordinate"
    strasse: str = ""
    hausnummer: str = ""
    ort: str = ""
    e: float | None = None
    n: float | None = None
    gemarkung: str = ""
    flur: str = ""
    flurstueck: str = ""
    bezeichnung: str = ""
    bauaufgabe: str = ""


class ProjectPatch(BaseModel):
    bezeichnung: str | None = None
    bauaufgabe: str | None = None
    hoehen: dict | None = None       # maximale Bebauungshöhe des Grundstücks (in data gespeichert)


class VariantCreate(BaseModel):
    kopie_von: int | None = None


def _404(x, what="Projekt"):
    if x is None:
        raise HTTPException(404, f"{what} nicht gefunden")
    return x


@app.exception_handler(SourceError)
async def source_error(_, e: SourceError):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=502, content={"detail": e.message, "quelle": e.source})


@app.get("/api/health")
def health():
    return {"ok": True, "version": app.version}


# ------------------------------------------------------------------ Projekte

@app.get("/api/projects")
def projects():
    return db.list_projects()


@app.post("/api/projects")
def create_project(req: IntakeRequest):
    if req.modus == "koordinate" and (req.e is None or req.n is None):
        raise HTTPException(422, "Bitte Ost- und Nordwert (EPSG:25832) angeben.")
    fields = intake(req.model_dump(), umgriff=float(db.get_settings()["umgriff_m"]))
    return db.create_project(fields)


@app.get("/api/projects/{pid}")
def project(pid: int):
    return _404(db.get_project(pid))


@app.patch("/api/projects/{pid}")
def patch_project(pid: int, p: ProjectPatch):
    return _404(db.update_project(pid, p.model_dump(exclude_none=True)))


@app.delete("/api/projects/{pid}")
def delete_project(pid: int):
    _404(db.delete_project(pid) or None)
    return {"ok": True}


# ------------------------------------------------------------------ Varianten

@app.get("/api/projects/{pid}/variants")
def variants(pid: int):
    _404(db.get_project(pid))
    return db.list_variants(pid)


@app.post("/api/projects/{pid}/variants")
def create_variant(pid: int, v: VariantCreate):
    _404(db.get_project(pid))
    return db.create_variant(pid, v.kopie_von)


@app.put("/api/projects/{pid}/variants/{vid}")
def save_variant(pid: int, vid: int, data: dict):
    return _404(db.save_variant(pid, vid, data), "Variante")


@app.delete("/api/projects/{pid}/variants/{vid}")
def delete_variant(pid: int, vid: int):
    if not db.delete_variant(pid, vid):
        raise HTTPException(409, "Die letzte Variante kann nicht gelöscht werden.")
    return {"ok": True}


# ------------------------------------------------------------------ Umgebungsmodell

class Bereich(BaseModel):
    bbox: list[float]


class Ausgeblendet(BaseModel):
    ids: list[str]


@app.get("/api/geocode")
def api_geocode(q: str):
    g = geocode(q)
    return {"label": g.label, "lon": g.lon, "lat": g.lat, "e": g.e, "n": g.n, "land": g.state_iso,
            "vermerk": GEO_ATTR}


@app.put("/api/projects/{pid}/bereich")
def set_bereich(pid: int, b: Bereich):
    p = _404(db.get_project(pid))
    bbox = geodata.check_bbox(b.bbox)
    pt = p["data"].get("punkt")
    if pt and not (bbox[0] <= pt[0] <= bbox[2] and bbox[1] <= pt[1] <= bbox[3]):
        raise HTTPException(422, "Der Bereich muss das Grundstück enthalten. Mit „Bereich um das Grundstück“ zurücksetzen.")
    data = dict(p["data"]); data["bereich"] = bbox
    return db.update_data(pid, data)


@app.put("/api/projects/{pid}/ausgeblendet")
def set_hidden(pid: int, a: Ausgeblendet):
    p = _404(db.get_project(pid))
    data = dict(p["data"]); data["ausgeblendet"] = sorted(set(a.ids))
    return db.update_data(pid, data)


@app.post("/api/projects/{pid}/geodata/{quelle}")
def fetch_geodata(pid: int, quelle: str):
    return geodata.fetch_source(_404(db.get_project(pid)), quelle)


@app.post("/api/projects/{pid}/scene")
def build_scene(pid: int):
    return geodata.build(_404(db.get_project(pid)))


@app.get("/api/projects/{pid}/scene")
def get_scene(pid: int):
    _404(db.get_project(pid))
    return geodata.load_scene(pid)


# ------------------------------------------------------------------ Kartenkacheln (über das Backend)

BASEMAP = ("https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_{v}/default/"
           "GLOBAL_WEBMERCATOR/{z}/{y}/{x}.png")
BASEMAP_VERMERK = "© GeoBasis-DE / BKG ({year}) CC BY 4.0"


def _tile(path, media):
    from fastapi.responses import Response
    return Response(path.read_bytes(), media_type=media, headers={"Cache-Control": "max-age=86400"})


@app.get("/api/tiles/basemap/{variante}/{z}/{x}/{y}.png")
def basemap_tile(variante: str, z: int, x: int, y: int):
    if variante not in ("farbe", "grau") or not 0 <= z <= 19:
        raise HTTPException(404)
    try:
        return _tile(cache.cached_get(BASEMAP.format(v=variante, z=z, x=x, y=y), max_age_days=30), "image/png")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"basemap.de nicht erreichbar ({e})") from e


@app.get("/api/tiles/dop/{land}/{z}/{x}/{y}.jpg")
def dop_tile(land: str, z: int, x: int, y: int):
    import math as _m
    if land not in ADAPTERS or not 10 <= z <= 21:
        raise HTTPException(404)
    w = ADAPTERS[land]().dop_wms()
    r = 20037508.342789244
    size = 2 * r / 2 ** z
    minx, maxy = -r + x * size, r - y * size
    params = {"SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap", "LAYERS": w["layer"], "STYLES": "",
              "CRS": "EPSG:3857", "BBOX": f"{minx},{maxy - size},{minx + size},{maxy}",
              "WIDTH": 256, "HEIGHT": 256, "FORMAT": "image/jpeg"}
    try:
        f = cache.cached_get(w["url"], params, max_age_days=30)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Luftbild nicht erreichbar ({e})") from e
    if f.read_bytes()[:2] != b"\xff\xd8":
        f.unlink(missing_ok=True)
        raise HTTPException(502, "Luftbild-Dienst lieferte kein Bild")
    return _tile(f, "image/jpeg")


@app.get("/api/projects/{pid}/luftbild.jpg")
def luftbild(pid: int):
    """Luftbild für den Ausschnitt der Szene in EPSG:25832, als Textur für das 3D-Gelände"""
    p = _404(db.get_project(pid))
    land = p["bundesland"]
    if land not in ADAPTERS:
        raise HTTPException(404)
    sf = geodata.SCENE_DIR / str(pid) / "scene.json"
    if not sf.exists():
        raise HTTPException(404, "Noch keine Geodaten")
    bbox = json.loads(sf.read_text())["bbox"]
    w = ADAPTERS[land]().dop_wms()
    px = int(min(2048, max(256, (bbox[2] - bbox[0]) / 0.25)))
    params = {"SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap", "LAYERS": w["layer"], "STYLES": "",
              "CRS": "EPSG:25832", "BBOX": ",".join(str(v) for v in bbox), "WIDTH": px, "HEIGHT": px, "FORMAT": "image/jpeg"}
    try:
        f = cache.cached_get(w["url"], params, max_age_days=30)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Luftbild nicht erreichbar ({e})") from e
    if f.read_bytes()[:2] != b"\xff\xd8":
        f.unlink(missing_ok=True)
        raise HTTPException(502, "Luftbild-Dienst lieferte kein Bild")
    return _tile(f, "image/jpeg")


@app.post("/api/projects/{pid}/auswertung.pdf")
def auswertung_pdf(pid: int, body: dict):
    _404(db.get_project(pid))
    from fastapi.responses import Response
    from .report import build_pdf
    return Response(build_pdf(body), media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="auswertung.pdf"'})


@app.get("/api/projects/{pid}/export/{fmt}")
def export_modell(pid: int, fmt: str, nullpunkt: bool = True):
    """Umgebungsmodell als Lageplan-DXF, 3D-DXF, IFC 4, IFC 2x3 oder OBJ (ZIP)"""
    from urllib.parse import quote
    from fastapi.responses import Response
    from . import export
    p = _404(db.get_project(pid))
    if fmt not in export.FORMATE:
        raise HTTPException(404, "Unbekanntes Exportformat.")
    scene = geodata.load_scene(pid)
    if not scene:
        raise HTTPException(409, "Noch keine Geodaten. Erst „Geodaten abrufen“.")
    name, media = export.FORMATE[fmt]
    data = export.export(scene, p["data"].get("ausgeblendet", []), fmt, nullpunkt, p.get("bezeichnung") or f"Projekt {pid}")
    fn = f"{p.get('bezeichnung') or 'Projekt'}_{name}".replace("/", "-")
    return Response(data, media_type=media, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(fn)}"})


@app.post("/api/zeichnung.dxf")
def zeichnung_dxf(body: dict):
    """Schnitt oder Ansicht des Umgebungsmodells als DXF (Linien kommen aus der Oberfläche)"""
    from fastapi.responses import Response
    from . import export
    return Response(export.zeichnung_dxf(body), media_type="application/dxf",
                    headers={"Content-Disposition": 'attachment; filename="zeichnung.dxf"'})


@app.get("/api/kartenvermerk/{land}")
def kartenvermerk(land: str):
    from datetime import date
    dop = ADAPTERS[land]().dop_wms()["attribution"] if land in ADAPTERS else ""
    return {"basemap": BASEMAP_VERMERK.format(year=date.today().year), "luftbild": dop}


# ------------------------------------------------------------------ Einstellungen

@app.get("/api/settings")
def settings():
    files = list(cache.CACHE_DIR.glob("*.bin")) if cache.CACHE_DIR.exists() else []
    return {
        "werte": db.get_settings(),
        "cache": {"pfad": str(cache.CACHE_DIR), "dateien": len(files),
                  "groesse_mb": round(sum(f.stat().st_size for f in files) / 1e6, 1)},
        "laender": [{"code": c, "name": a.name, "quellen": [s.__dict__ | {"fetched_at": None} for s in a().sources()]}
                    for c, a in ADAPTERS.items()],
    }


@app.put("/api/settings")
def save_settings(values: dict):
    return db.save_settings(values)


@app.delete("/api/cache")
def clear_cache():
    n = 0
    if cache.CACHE_DIR.exists():
        for f in cache.CACHE_DIR.iterdir():
            if f.is_file():
                f.unlink()
                n += 1
    return {"geloescht": n}


# ------------------------------------------------------------------ Frontend (gebaut)

DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        # index.html nie zwischenspeichern: nach einem Neubau verweist sie auf neue Dateinamen
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-cache"})
