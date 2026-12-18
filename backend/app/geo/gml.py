"""Lesen von GML 3.2 (ALKIS vereinfacht) und CityGML 1.0/2.0 (LoD2)."""
from __future__ import annotations

from pathlib import Path
from typing import Iterator

from lxml import etree
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union

GML = "http://www.opengis.net/gml/3.2"
GML31 = "http://www.opengis.net/gml"


def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def poslist(text: str, dim: int) -> list[tuple[float, ...]]:
    v = [float(x) for x in text.split()]
    return [tuple(v[i:i + dim]) for i in range(0, len(v) - dim + 1, dim)]


def _ring(el, default_dim: int) -> list[tuple[float, ...]]:
    pl = next((c for c in el.iter() if local(c.tag) == "posList"), None)
    if pl is not None:
        dim = int(pl.get("srsDimension") or default_dim)
        return poslist(pl.text or "", dim)
    pts = [tuple(float(x) for x in (p.text or "").split())
           for p in el.iter() if local(p.tag) == "pos"]
    return pts


def polygons_2d(geom_el) -> Polygon | MultiPolygon | None:
    """Alle gml:Polygon unterhalb eines Elements zu einer 2D-Fläche."""
    polys = []
    for p in geom_el.iter():
        if local(p.tag) != "Polygon":
            continue
        ext, holes = None, []
        for c in p:
            if local(c.tag) == "exterior":
                ext = [q[:2] for q in _ring(c, 2)]
            elif local(c.tag) == "interior":
                holes.append([q[:2] for q in _ring(c, 2)])
        if ext and len(ext) >= 3:
            polys.append(Polygon(ext, holes))
    if not polys:
        return None
    g = polys[0] if len(polys) == 1 else unary_union(polys)
    return g if g.is_valid else g.buffer(0)


def polygons_3d(geom_el) -> list[list[list[tuple[float, float, float]]]]:
    """Alle Polygone als Liste von Ringen mit 3D-Punkten."""
    out = []
    for p in geom_el.iter():
        if local(p.tag) != "Polygon":
            continue
        rings = []
        for c in p:
            if local(c.tag) in ("exterior", "interior"):
                rings.append([tuple(q[:3]) for q in _ring(c, 3)])
        if rings and len(rings[0]) >= 3:
            out.append(rings)
    return out


def iter_features(path: Path, feature_names: set[str]) -> Iterator:
    """Streamt Features mit den gegebenen lokalen Namen aus einer großen Datei."""
    for _, el in etree.iterparse(str(path), events=("end",), huge_tree=True):
        if local(el.tag) in feature_names:
            yield el
            el.clear()
            parent = el.getparent()
            if parent is not None:
                while el.getprevious() is not None:
                    del parent[0]


def child_text(el, name: str) -> str:
    for c in el:
        if local(c.tag) == name:
            if c.text and c.text.strip():
                return c.text.strip()
            tp = next((x for x in c.iter() if local(x.tag) == "timePosition"), None)
            return (tp.text or "").strip() if tp is not None else ""
    return ""
