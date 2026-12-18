"""Abruf der Geodaten je Quelle und Aufbau der Szene für ein Projekt.

Der Browser ruft jede Quelle einzeln auf (/geodata/{quelle}) und zeigt so den
Fortschritt je Quelle. Die Daten landen im Dateicache; die Szene wird danach
aus dem Cache zusammengesetzt und je Projekt gespeichert.
"""
from __future__ import annotations

import json
import math
import time
from datetime import datetime
from pathlib import Path

from .adapters import adapter_for
from .adapters.base import SourceError
from .geo.scene import build_scene
from .store import db

MAX_SIZE = 600.0
SOURCES = {
    "flurstuecke": ("Flurstücke (ALKIS)", lambda ad, bb: ad.parcels(bb)),
    "gebaeude": ("Gebäudeumringe (ALKIS)", lambda ad, bb: ad.footprints(bb)),
    "nutzung": ("Nutzung (ALKIS)", lambda ad, bb: ad.landuse(bb)),
    "lod2": ("3D-Gebäude (LoD2)", lambda ad, bb: ad.buildings_3d(bb)),
    "gelaende": ("Gelände (DGM1)", lambda ad, bb: ad.terrain(bb)),
}
SCENE_DIR = db.DB_PATH.parent / "projects"


def scene_path(pid: int) -> Path:
    return SCENE_DIR / f"{pid}" / "scene.json"


def check_bbox(bbox: list[float]) -> list[float]:
    e0, n0, e1, n1 = map(float, bbox)
    if e1 <= e0 or n1 <= n0:
        raise SourceError("Bereich", "Der Bereich ist leer.")
    if e1 - e0 > MAX_SIZE + 0.5 or n1 - n0 > MAX_SIZE + 0.5:
        raise SourceError("Bereich", f"Der Bereich ist größer als {MAX_SIZE:.0f} × {MAX_SIZE:.0f} m.")
    return [round(e0, 1), round(n0, 1), round(e1, 1), round(n1, 1)]


def project_bbox(p: dict) -> list[float]:
    return p["data"].get("bereich") or p["data"]["umgriff"]


def fetch_source(p: dict, key: str) -> dict:
    if key not in SOURCES:
        raise SourceError("Abruf", f"Unbekannte Quelle {key}")
    title, fn = SOURCES[key]
    ad = adapter_for(p["bundesland"])
    t = time.time()
    res = fn(ad, tuple(project_bbox(p)))
    info = {"quelle": key, "titel": title, "dauer_s": round(time.time() - t, 1)}
    if key == "gelaende":
        info.update(anzahl=int(res.heights.size), min=round(res.z_min, 2), max=round(res.z_max, 2))
        if p["data"]["nullpunkt"].get("H") is None:
            data = dict(p["data"])
            data["nullpunkt"] = {**data["nullpunkt"], "H": math.floor(res.z_min)}
            db.update_data(p["id"], data)
    else:
        info["anzahl"] = len(res)
    if getattr(ad, "warnings", None):
        info["hinweis"] = " ".join(ad.warnings)
    return info


def build(p: dict) -> dict:
    ad = adapter_for(p["bundesland"])
    bb = tuple(project_bbox(p))
    errors, res = {}, {}
    for key, (title, fn) in SOURCES.items():
        try:
            res[key] = fn(ad, bb)   # aus dem Cache, nach fetch_source schnell
        except SourceError as e:
            errors[key] = f"{title}: {e.message}"
    if "gelaende" not in res:
        raise SourceError("Gelände", errors.get("gelaende", "nicht verfügbar") + " – ohne Gelände kein 3D-Modell.")
    nz = p["data"]["nullpunkt"]
    origin = (nz["E"], nz["N"], nz["H"] if nz.get("H") is not None else math.floor(res["gelaende"].z_min))
    scene = build_scene(bb, origin, res.get("flurstuecke", []), res.get("gebaeude", []), res.get("lod2", []),
                        res["gelaende"], p["data"]["grundstueck"]["id"], landuse=res.get("nutzung"))
    scene["fehler"] = errors
    scene["quellen"] = [{"titel": s.title, "anbieter": s.provider, "url": s.url, "lizenz": s.license,
                         "vermerk": s.attribution} for s in ad.sources()]
    scene["erstellt"] = datetime.now().isoformat(timespec="seconds")
    path = scene_path(p["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(scene, ensure_ascii=False))
    return scene


def load_scene(pid: int) -> dict | None:
    f = scene_path(pid)
    return json.loads(f.read_text()) if f.exists() else None
