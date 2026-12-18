"""Aufbereitung der Geodaten zu einer 3D-Szene für den Browser.

Alle Koordinaten der Szene sind lokal: Projektnullpunkt (E, N, H) abgezogen,
x = Ost, y = Nord, z = Höhe, in Metern. Geometrie wird als base64-Float32
übertragen, damit auch 600 × 600 m flüssig bleiben.
"""
from __future__ import annotations

import base64
import math

import mapbox_earcut as earcut
import numpy as np
from contourpy import contour_generator
from shapely.geometry import box

from ..adapters.base import Building3D, Footprint, Parcel, Terrain
from ..adapters.common import ROOF_SOURCE_LABELS


def b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a, dtype="<f4").tobytes()).decode()


# ------------------------------------------------------------------ Gelände

def terrain_block(ter: Terrain, origin, max_cells: int = 360_000) -> tuple[dict, np.ndarray, float, float, float]:
    """Gelände ggf. ausgedünnt; gibt Szenenblock und das benutzte Raster zurück."""
    step = max(1, math.ceil(math.sqrt(ter.heights.size / max_cells)))
    h = ter.heights[::step, ::step]
    cell = ter.cell * step
    # Zellmittelpunkte: Zeile 0 = Norden
    x0 = ter.origin_e + cell / 2 - origin[0]
    y0 = ter.origin_n - cell / 2 - origin[1]
    hz = np.where(np.isnan(h), np.nanmin(h), h) - origin[2]
    block = {"cols": int(h.shape[1]), "rows": int(h.shape[0]), "cell": cell, "x0": x0, "y0": y0,
             "heights": b64(hz), "rasterweite_quelle": ter.cell}
    return block, hz, x0, y0, cell


class Sampler:
    """Bilineare Geländehöhe an lokalen Punkten."""

    def __init__(self, hz: np.ndarray, x0: float, y0: float, cell: float):
        self.h, self.x0, self.y0, self.c = hz, x0, y0, cell

    def __call__(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        fx = np.clip((x - self.x0) / self.c, 0, self.h.shape[1] - 1.001)
        fy = np.clip((self.y0 - y) / self.c, 0, self.h.shape[0] - 1.001)
        i, j = fy.astype(int), fx.astype(int)
        dy, dx = fy - i, fx - j
        h = self.h
        return (h[i, j] * (1 - dx) * (1 - dy) + h[i, j + 1] * dx * (1 - dy)
                + h[i + 1, j] * (1 - dx) * dy + h[i + 1, j + 1] * dx * dy)


def drape(coords, sample: Sampler, origin, step: float = 1.0, lift: float = 0.15) -> list[float]:
    """Linie auf das Gelände legen, Stützpunkte etwa alle `step` m."""
    pts = np.asarray(coords, dtype=float)[:, :2] - np.array(origin[:2])
    out = []
    for a, b in zip(pts[:-1], pts[1:]):
        n = max(1, int(np.hypot(*(b - a)) / step))
        t = np.linspace(0, 1, n, endpoint=False)
        seg = a + (b - a) * t[:, None]
        out.append(seg)
    out.append(pts[-1:])
    p = np.vstack(out)
    z = sample(p[:, 0], p[:, 1]) + lift
    return np.round(np.column_stack([p, z]), 2).ravel().tolist()


def contours(hz: np.ndarray, x0: float, y0: float, cell: float, interval: float, origin_h: float) -> list[dict]:
    xs = x0 + np.arange(hz.shape[1]) * cell
    ys = y0 - np.arange(hz.shape[0]) * cell
    gen = contour_generator(xs, ys, hz, line_type="Separate")
    lo = math.ceil((hz.min() + origin_h) / interval) * interval
    hi = math.floor((hz.max() + origin_h) / interval) * interval
    out = []
    for lv in np.arange(lo, hi + 1e-6, interval):
        lines = gen.lines(lv - origin_h)
        if lines:
            z = lv - origin_h + 0.05
            out.append({"hoehe": round(float(lv), 2), "haupt": bool(round(lv) % 5 == 0),
                        "linien": [np.round(np.column_stack([l, np.full(len(l), z)]), 2).ravel().tolist()
                                   for l in lines if len(l) > 1]})
    return out


# ------------------------------------------------------------------ Gebäude

def _triangulate(rings: list[np.ndarray]) -> np.ndarray:
    """Ebenes 3D-Polygon (mit Löchern) in Dreiecke zerlegen."""
    pts = np.vstack(rings)
    ext = rings[0]
    # Normale nach Newell
    n = np.zeros(3)
    for a, b in zip(ext, np.roll(ext, -1, axis=0)):
        n += np.array([(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])])
    if np.linalg.norm(n) < 1e-9:
        return np.empty((0, 3))
    drop = int(np.argmax(np.abs(n)))
    p2 = np.delete(pts, drop, axis=1)
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    idx = earcut.triangulate_float64(p2, ends)
    return pts[idx]


def _rings(surface, origin) -> list[np.ndarray]:
    out = []
    for r in surface.rings:
        a = np.asarray(r, dtype=float) - np.array(origin)
        if len(a) > 1 and np.allclose(a[0], a[-1]):
            a = a[:-1]
        if len(a) >= 3:
            out.append(a)
    return out


def building_block(b: Building3D, fp: Footprint | None, origin) -> dict:
    roof, wall = [], []
    ground_z, roof_z = [], []
    for s in b.surfaces:
        rings = _rings(s, origin)
        if not rings:
            continue
        if s.kind == "ground":
            ground_z += [p[2] for p in rings[0]]
            continue
        if s.kind == "closure":
            continue
        tri = _triangulate(rings)
        (roof if s.kind == "roof" else wall).append(tri)
        if s.kind == "roof":
            roof_z += [p[2] for p in rings[0]]
    allz = [p[2] for s in b.surfaces for r in s.rings for p in r]
    zmin_abs = min(allz)
    ground = (min(ground_z) + origin[2]) if ground_z else zmin_abs
    ridge = (max(roof_z) + origin[2]) if roof_z else max(allz)
    eave = (min(roof_z) + origin[2]) if roof_z else ridge
    xs = [p[0] - origin[0] for s in b.surfaces for p in s.rings[0]]
    ys = [p[1] - origin[1] for s in b.surfaces for p in s.rings[0]]
    return {
        "id": b.id, "alkis": b.alkis_ref,
        "adresse": fp.address if fp else "", "funktion": fp.function if fp else "",
        "dachform": b.roof_type, "pruefen": b.roof_needs_check,
        "dachquelle": ROOF_SOURCE_LABELS.get(b.roof_height_source or "", "keine Angabe"),
        "hoehe_gelaende": round(ground, 2), "traufe": round(eave, 2), "first": round(ridge, 2),
        "hoehe_ueber_gelaende": round(ridge - ground, 2),
        "mitte": [round((min(xs) + max(xs)) / 2, 2), round((min(ys) + max(ys)) / 2, 2)],
        "dach": b64(np.vstack(roof)) if roof else "", "wand": b64(np.vstack(wall)) if wall else "",
        "umring": [[round(x - origin[0], 2), round(y - origin[1], 2)] for x, y in fp.geometry.exterior.coords] if fp and hasattr(fp.geometry, "exterior")
        else None,
    }


def match_footprints(b3d: list[Building3D], fps: list[Footprint]) -> dict[str, Footprint]:
    """LoD2-Gebäude -> ALKIS-Umring, zuerst über die ALKIS-Kennung, sonst über die Lage."""
    by_id = {f.id[:16]: f for f in fps if f.id}
    out = {}
    from shapely.geometry import Point
    for b in b3d:
        f = by_id.get((b.alkis_ref or "")[:16])
        if f is None:
            g = [p for s in b.surfaces if s.kind == "ground" for p in s.rings[0]]
            if g:
                c = Point(sum(p[0] for p in g) / len(g), sum(p[1] for p in g) / len(g))
                f = next((x for x in fps if x.geometry is not None and x.geometry.contains(c)), None)
        if f is not None:
            out[b.id] = f
    return out


def _ring2d(g, origin) -> list[list[list[float]]]:
    """Polygon(e) als Liste äußerer Ringe in lokalen Koordinaten."""
    out = []
    for poly in getattr(g, "geoms", [g]):
        if hasattr(poly, "exterior"):
            out.append([[round(x - origin[0], 3), round(y - origin[1], 3)] for x, y in poly.exterior.coords])
    return out


# ------------------------------------------------------------------ Szene

def build_scene(bbox, origin, parcels: list[Parcel], fps: list[Footprint], b3d: list[Building3D],
                ter: Terrain, own_parcel_id: str | None, landuse: list | None = None) -> dict:
    tblock, hz, x0, y0, cell = terrain_block(ter, origin)
    sample = Sampler(hz, x0, y0, cell)
    area = box(*bbox)
    fpm = match_footprints(b3d, fps)
    buildings = [building_block(b, fpm.get(b.id), origin) for b in b3d]
    plines = []
    for p in parcels:
        if p.geometry is None:
            continue
        g = p.geometry.intersection(area.buffer(1))
        for poly in getattr(g, "geoms", [g]):
            if poly.is_empty or not hasattr(poly, "exterior"):
                continue
            c = p.geometry.representative_point()
            plines.append({"id": p.id, "nummer": p.nummer, "flur": p.flur, "gemarkung": p.gemarkung,
                           "eigen": p.id == own_parcel_id,
                           "linie": drape(list(poly.exterior.coords), sample, origin),
                           "ring": _ring2d(p.geometry, origin),
                           "label": [round(c.x - origin[0], 2), round(c.y - origin[1], 2)]})
    stats = {
        "ausschnitt": [bbox[2] - bbox[0], bbox[3] - bbox[1]],
        "flurstuecke": len(parcels), "gebaeudeumringe": sum(1 for f in fps if f.geometry is not None and f.geometry.intersects(area)),
        "gebaeude_3d": len(b3d), "dachhoehe_pruefen": sum(1 for b in b3d if b.roof_needs_check),
        "gelaende_min": round(ter.z_min, 2), "gelaende_max": round(ter.z_max, 2),
        "rasterweite": ter.cell, "rasterweite_3d": cell,
        "nullpunkt": {"E": origin[0], "N": origin[1], "H": origin[2]},
    }
    nutz = None
    if landuse is not None:
        nutz = []
        for u in landuse:
            if u.geometry is None or not u.geometry.intersects(area.buffer(50)):
                continue
            nutz.append({"art": u.art, "bez": u.bez, "oeffentlich": u.public, "ring": _ring2d(u.geometry, origin)})
    return {"bbox": list(bbox), "nullpunkt": stats["nullpunkt"], "statistik": stats, "gelaende": tblock, "nutzung": nutz,
            "gebaeude": buildings, "flurstuecke": plines,
            "hoehenlinien": contours(hz, x0, y0, cell, 1.0, origin[2])}
