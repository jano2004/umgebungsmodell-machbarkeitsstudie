"""Etappe 1: Datenabruf für eine Adresse testen.

Aufruf:
    python -m scripts.probe "Im Wiesengrund 48, 53639 Königswinter" --out ../out/nrw

Ergebnis: summary.json, lageplan.png (Draufsicht) und modell3d.png (3D-Vorschau).
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.adapters import ISO_TO_CODE, adapter_for  # noqa: E402
from app.adapters.base import SourceError  # noqa: E402
from app.geocode import ATTRIBUTION as GEO_ATTR, geocode  # noqa: E402
from shapely.geometry import Point, box  # noqa: E402


def de(x: float, nd: int = 2) -> str:
    s = f"{x:,.{nd}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def step(name: str, fn):
    t = time.time()
    print(f"  {name} …", end="", flush=True)
    try:
        r = fn()
        print(f" ok ({time.time() - t:.1f} s)")
        return r, None
    except SourceError as e:
        print(f" FEHLER: {e.message}")
        return None, e.message


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("address")
    ap.add_argument("--size", type=float, default=300.0, help="Kantenlänge des Umgriffs in m")
    ap.add_argument("--out", default="out")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    print(f"Adresse: {a.address}")
    g = geocode(a.address)
    code = ISO_TO_CODE.get(g.state_iso or "")
    print(f"  gefunden: {g.label}\n  Bundesland: {g.state_iso} -> Adapter {code}")
    ad = adapter_for(code)
    h = a.size / 2
    bbox = (round(g.e - h), round(g.n - h), round(g.e + h), round(g.n + h))

    errors = {}
    parcels, errors["Flurstücke"] = step("Flurstücke (ALKIS)", lambda: ad.parcels(bbox))
    fps, errors["Gebäudeumringe"] = step("Gebäudeumringe (ALKIS)", lambda: ad.footprints(bbox))
    b3d, errors["3D-Gebäude"] = step("3D-Gebäude (LoD2)", lambda: ad.buildings_3d(bbox))
    ter, errors["Gelände"] = step("Gelände (DGM1)", lambda: ad.terrain(bbox))
    errors = {k: v for k, v in errors.items() if v}

    area = box(*bbox)
    pt = Point(g.e, g.n)
    own = next((p for p in parcels or [] if p.geometry is not None and p.geometry.contains(pt)), None)
    if own is None and parcels:
        own = min(parcels, key=lambda p: p.geometry.distance(pt))
    fps_in = [f for f in fps or [] if f.geometry is not None and f.geometry.intersects(area)]
    check = [b for b in b3d or [] if b.roof_needs_check]

    origin = None
    summary = {
        "adresse": g.label, "bundesland": ad.name,
        "punkt_utm": [round(g.e, 2), round(g.n, 2)],
        "ausschnitt_m": [bbox[2] - bbox[0], bbox[3] - bbox[1]], "bbox_epsg25832": bbox,
        "flurstuecke": len(parcels or []), "gebaeudeumringe": len(fps_in), "gebaeude_3d": len(b3d or []),
        "gebaeude_dachhoehe_pruefen": len(check),
        "dachhoehe_quellen": sorted({b.roof_height_source or "–" for b in b3d or []}),
        "fehler": errors,
    }
    if own:
        summary["flurstueck_am_punkt"] = {"gemarkung": own.gemarkung, "flur": own.flur, "nummer": own.nummer,
                                          "flaeche_amtlich_m2": own.area_official,
                                          "flaeche_geometrie_m2": round(own.geometry.area, 1), "lage": own.lage}
    if ter is not None:
        zmin, zmax = ter.z_min, ter.z_max
        origin = (round(g.e / 10) * 10, round(g.n / 10) * 10, math.floor(zmin))
        summary.update({"gelaende_min_m_nhn": round(zmin, 2), "gelaende_max_m_nhn": round(zmax, 2),
                        "rasterweite_m": ter.cell, "projektnullpunkt": {"E": origin[0], "N": origin[1], "H": origin[2]}})
    summary["quellen"] = [{"titel": s.title, "anbieter": s.provider, "url": s.url, "lizenz": s.license,
                           "vermerk": s.attribution} for s in ad.sources()] + [{"titel": "Adresssuche", "vermerk": GEO_ATTR}]
    if b3d and fps_in:
        refs = {b.alkis_ref for b in b3d if b.alkis_ref}
        summary["lod2_mit_alkis_verweis"] = sum(1 for f in fps_in if f.id[:16] in {r[:16] for r in refs})

    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))

    print("\nÜbersicht")
    print(f"  Ausschnitt: {summary['ausschnitt_m'][0]:.0f} × {summary['ausschnitt_m'][1]:.0f} m")
    if own:
        print(f"  Flurstück am Punkt: Gemarkung {own.gemarkung}, Flur {own.flur}, Nr. {own.nummer}, "
              f"{de(own.area_official or 0, 0)} m² ({own.lage})")
    print(f"  Flurstücke: {summary['flurstuecke']}, Gebäudeumringe: {summary['gebaeudeumringe']}, "
          f"3D-Gebäude: {summary['gebaeude_3d']}, davon Dachhöhe prüfen: {summary['gebaeude_dachhoehe_pruefen']}")
    if ter is not None:
        print(f"  Gelände: {de(summary['gelaende_min_m_nhn'])} bis {de(summary['gelaende_max_m_nhn'])} m ü. NHN, "
              f"Raster {de(ter.cell, 1)} m")
        print(f"  Projektnullpunkt: E {origin[0]}, N {origin[1]}, H {origin[2]} m ü. NHN")
    for k, v in errors.items():
        print(f"  Hinweis: {k} nicht verfügbar – {v}")

    render(out, bbox, parcels or [], fps_in, b3d or [], ter, own, origin, ad, g)
    print(f"\nDateien in {out.resolve()}")


def render(out, bbox, parcels, fps, b3d, ter, own, origin, ad, g):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    src = "; ".join(sorted({s.attribution for s in ad.sources()}))
    # ---------------- Lageplan
    fig, ax = plt.subplots(figsize=(10, 10), dpi=150)
    if ter is not None:
        ext = (ter.origin_e, ter.origin_e + ter.heights.shape[1] * ter.cell,
               ter.origin_n - ter.heights.shape[0] * ter.cell, ter.origin_n)
        ax.imshow(ter.heights, extent=ext, cmap="Greens_r", alpha=0.35)
        xs = np.linspace(ext[0], ext[1], ter.heights.shape[1])
        ys = np.linspace(ext[3], ext[2], ter.heights.shape[0])
        lv = np.arange(math.floor(ter.z_min), math.ceil(ter.z_max) + 1, 1.0)
        cs = ax.contour(xs, ys, ter.heights, levels=lv, colors="#777", linewidths=0.3)
        ax.clabel(cs, levels=lv[lv % 5 == 0], fmt="%d", fontsize=5)
    for f in fps:
        for poly in getattr(f.geometry, "geoms", [f.geometry]):
            ax.fill(*poly.exterior.xy, color="#ddd", ec="#333", lw=0.4)
    for b in b3d:
        for s in b.surfaces:
            if s.kind == "roof":
                r = s.rings[0]
                ax.fill([p[0] for p in r], [p[1] for p in r], color="#ff9800" if b.roof_needs_check else "#c62828",
                        alpha=0.55, lw=0)
    for p in parcels:
        for poly in getattr(p.geometry, "geoms", [p.geometry]):
            ax.plot(*poly.exterior.xy, color="#d32f2f", lw=0.5)
        c = p.geometry.representative_point()
        if bbox[0] < c.x < bbox[2] and bbox[1] < c.y < bbox[3]:
            ax.text(c.x, c.y, p.nummer, fontsize=4, ha="center", color="#b71c1c")
    if own:
        for poly in getattr(own.geometry, "geoms", [own.geometry]):
            ax.plot(*poly.exterior.xy, color="black", lw=1.8)
    ax.plot(g.e, g.n, "k+", ms=10)
    ax.set_xlim(bbox[0], bbox[2]); ax.set_ylim(bbox[1], bbox[3]); ax.set_aspect("equal")
    ax.ticklabel_format(useOffset=False, style="plain"); ax.tick_params(labelsize=6)
    ax.set_title(f"Lageplan-Vorschau {g.label[:80]}\nEPSG:25832, Dächer rot (orange = Dachhöhe prüfen), "
                 f"Flurstücke rot, Höhenlinien 1 m", fontsize=8)
    fig.text(0.01, 0.005, src, fontsize=5)
    fig.savefig(out / "lageplan.png", bbox_inches="tight"); plt.close(fig)

    # ---------------- 3D
    if ter is None or origin is None:
        return
    fig = plt.figure(figsize=(12, 9), dpi=150)
    ax = fig.add_subplot(111, projection="3d")
    step_ = max(1, int(round(3 / ter.cell)))
    H = ter.heights[::step_, ::step_]
    xs = ter.origin_e + (np.arange(H.shape[1]) * step_ + 0.5) * ter.cell - origin[0]
    ys = ter.origin_n - (np.arange(H.shape[0]) * step_ + 0.5) * ter.cell - origin[1]
    X, Y = np.meshgrid(xs, ys)
    ax.plot_surface(X, Y, H - origin[2], color="#8bc34a", alpha=0.9, linewidth=0, shade=True, zorder=0)
    polys, cols = [], []
    for b in b3d:
        for s in b.surfaces:
            if s.kind in ("ground", "closure"):
                continue
            polys.append([(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]) for p in s.rings[0]])
            cols.append("#ff9800" if b.roof_needs_check and s.kind == "roof" else ("#c62828" if s.kind == "roof" else "#e0e0e0"))
    pc = Poly3DCollection(polys, facecolors=cols, edgecolors="#555", linewidths=0.1)
    ax.add_collection3d(pc)
    for p in parcels:
        for poly in getattr(p.geometry, "geoms", [p.geometry]):
            px, py = np.array(poly.exterior.xy)
            ok = (px > bbox[0]) & (px < bbox[2]) & (py > bbox[1]) & (py < bbox[3])
            if not ok.any():
                continue
            ci = np.clip(((ter.origin_n - py) / ter.cell).astype(int), 0, ter.heights.shape[0] - 1)
            cj = np.clip(((px - ter.origin_e) / ter.cell).astype(int), 0, ter.heights.shape[1] - 1)
            pz = ter.heights[ci, cj] - origin[2] + 0.2
            pz[~ok] = np.nan
            ax.plot(px - origin[0], py - origin[1], pz, color="#d32f2f", lw=0.4)
    half = (bbox[2] - bbox[0]) / 2
    ax.set_xlim(-half, half); ax.set_ylim(-half, half)
    zr = max(30, float(np.nanmax(H)) - origin[2] + 20)
    ax.set_zlim(0, zr); ax.set_box_aspect((1, 1, zr / (2 * half)))
    ax.view_init(elev=35, azim=-60)
    ax.set_title(f"3D-Vorschau (Projektnullpunkt E {origin[0]}, N {origin[1]}, H {origin[2]} m ü. NHN)", fontsize=8)
    fig.text(0.01, 0.01, src, fontsize=5)
    fig.savefig(out / "modell3d.png", bbox_inches="tight"); plt.close(fig)


if __name__ == "__main__":
    main()
