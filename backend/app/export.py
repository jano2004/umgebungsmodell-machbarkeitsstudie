"""Exporte des Umgebungsmodells: Lageplan DXF (2D), 3D-DXF, IFC 4 / IFC 2x3, OBJ.

Quelle ist die gespeicherte Szene (lokale Koordinaten in m relativ zum Projektnullpunkt,
Höhen relativ zu H). Ausgeblendete Gebäude (Abriss) fehlen in den 3D-Exporten und stehen
im Lageplan auf einer eigenen gelben Ebene.

Lage: wahlweise auf den Projektnullpunkt verschoben (E/N abgezogen) oder in UTM (EPSG:25832).
Höhen bleiben immer in m ü. NHN (DHHN2016).
"""
from __future__ import annotations

import base64
import io
import math
import time
import uuid
import zipfile

import numpy as np

FORMATE = {
    "lageplan_dxf": ("Lageplan.dxf", "application/dxf"),
    "modell_dxf": ("3D-Modell.dxf", "application/dxf"),
    "ifc4": ("Umgebungsmodell_IFC4.ifc", "application/x-step"),
    "ifc2x3": ("Umgebungsmodell_IFC2x3.ifc", "application/x-step"),
    "obj": ("Umgebungsmodell_OBJ.zip", "application/zip"),
}

# Ebenen: Name, ACI-Farbe
LAYER = {
    "FLURSTUECKE": 1, "FLURSTUECKSNUMMERN": 1, "GRUNDSTUECK": 7, "GEBAEUDE": 8, "ABBRUCHGEBAEUDE": 2,
    "HOEHENLINIEN": 3, "HOEHENLINIEN_HAUPT": 3, "HOEHENTEXTE": 3, "GELAENDE": 3, "GEBAEUDE_DACH": 1, "GEBAEUDE_WAND": 9,
}


def _f32(b64: str) -> np.ndarray:
    return np.frombuffer(base64.b64decode(b64), dtype="<f4") if b64 else np.zeros(0, dtype="<f4")


class Szene:
    """Szene mit Verschiebung: lokale Koordinaten -> Export-Koordinaten"""

    def __init__(self, scene: dict, hidden: list[str], nullpunkt: bool):
        self.s = scene
        self.hidden = set(hidden or [])
        np_ = scene["nullpunkt"]
        self.E, self.N, self.H = float(np_["E"]), float(np_["N"]), float(np_["H"])
        self.dx, self.dy = (0.0, 0.0) if nullpunkt else (self.E, self.N)
        self.nullpunkt = nullpunkt

    def xy(self, x: float, y: float) -> tuple[float, float]:
        return (x + self.dx, y + self.dy)

    def xyz(self, x: float, y: float, z_rel: float) -> tuple[float, float, float]:
        return (x + self.dx, y + self.dy, z_rel + self.H)

    def gebaeude(self, mit_hidden=False):
        return [g for g in self.s.get("gebaeude", []) if mit_hidden or g["id"] not in self.hidden]

    def tris(self, g: dict, key: str) -> np.ndarray:
        """Dreiecke eines Gebäudes (n, 3, 3) in Export-Koordinaten"""
        a = _f32(g.get(key, "")).astype(np.float64).reshape(-1, 3, 3).copy()
        a[:, :, 0] += self.dx; a[:, :, 1] += self.dy; a[:, :, 2] += self.H
        return a

    def gelaende(self, step: int = 1):
        """Gitter (xs, ys, z) mit z in m ü. NHN, NaN = keine Daten"""
        t = self.s["gelaende"]
        z = _f32(t["heights"]).reshape(t["rows"], t["cols"]).astype(np.float64)[::step, ::step] + self.H
        xs = t["x0"] + np.arange(0, t["cols"], step) * t["cell"] + self.dx
        ys = t["y0"] - np.arange(0, t["rows"], step) * t["cell"] + self.dy
        return xs, ys, z

    def gelaende_quads(self, step: int = 1):
        """Vierecke des Geländes als Liste von 4 Punkten (nur vollständige Zellen)"""
        xs, ys, z = self.gelaende(step)
        out = []
        for r in range(len(ys) - 1):
            for c in range(len(xs) - 1):
                q = (z[r, c], z[r, c + 1], z[r + 1, c + 1], z[r + 1, c])
                if any(math.isnan(v) for v in q):
                    continue
                out.append(((xs[c], ys[r], q[0]), (xs[c + 1], ys[r], q[1]), (xs[c + 1], ys[r + 1], q[2]), (xs[c], ys[r + 1], q[3])))
        return out


# ------------------------------------------------------------------ DXF

def _dxf_doc():
    import ezdxf
    doc = ezdxf.new("R2010", setup=True)
    doc.units = 6  # Meter
    doc.header["$INSUNITS"] = 6
    doc.header["$MEASUREMENT"] = 1
    for name, col in LAYER.items():
        doc.layers.add(name, color=col)
    return doc


def _dxf_bytes(doc) -> bytes:
    s = io.StringIO()
    doc.write(s)
    return s.getvalue().encode("utf-8")


def _info_text(msp, sz: Szene, x: float, y: float, z: float = 0.0):
    lage = "Projektnullpunkt" if sz.nullpunkt else "UTM EPSG:25832"
    t = (f"Koordinaten: {lage}, Einheit Meter, Höhen m ü. NHN (DHHN2016). "
         f"Projektnullpunkt E {sz.E:.0f} N {sz.N:.0f}.")
    msp.add_text(t, height=1.2, dxfattribs={"layer": "0", "insert": (x, y, z)})


def lageplan_dxf(sz: Szene) -> bytes:
    doc = _dxf_doc(); msp = doc.modelspace()
    for f in sz.s.get("flurstuecke", []):
        for ring in f["ring"]:
            msp.add_lwpolyline([sz.xy(*p) for p in ring], close=True, dxfattribs={"layer": "GRUNDSTUECK" if f.get("eigen") else "FLURSTUECKE"})
        if f.get("label"):
            msp.add_text(f.get("nummer", ""), height=1.0, dxfattribs={"layer": "FLURSTUECKSNUMMERN"}).set_placement(sz.xy(*f["label"]), align=_mc())
    for g in sz.gebaeude(mit_hidden=True):
        if not g.get("umring"):
            continue
        layer = "ABBRUCHGEBAEUDE" if g["id"] in sz.hidden else "GEBAEUDE"
        msp.add_lwpolyline([sz.xy(*p) for p in g["umring"]], close=True, dxfattribs={"layer": layer})
    for hl in sz.s.get("hoehenlinien", []):
        layer = "HOEHENLINIEN_HAUPT" if hl.get("haupt") else "HOEHENLINIEN"
        for flat in hl["linien"]:
            pts = [sz.xy(flat[i], flat[i + 1]) for i in range(0, len(flat), 3)]
            if len(pts) < 2:
                continue
            msp.add_lwpolyline(pts, dxfattribs={"layer": layer, "elevation": float(hl["hoehe"])})
            if hl.get("haupt") and len(pts) >= 6:
                m = pts[len(pts) // 2]
                msp.add_text(f"{hl['hoehe']:.0f}", height=0.8, dxfattribs={"layer": "HOEHENTEXTE"}).set_placement(m, align=_mc())
    x0, y0 = sz.xy(sz.s["gelaende"]["x0"], sz.s["gelaende"]["y0"] + 4)
    _info_text(msp, sz, x0, y0)
    return _dxf_bytes(doc)


def _mc():
    from ezdxf.enums import TextEntityAlignment
    return TextEntityAlignment.MIDDLE_CENTER


def _polyface(msp, faces, layer):
    """Polyface-Netz, in Stücke von höchstens 30 000 Punkten geteilt (16-Bit-Indizes in DXF)"""
    chunk, n = [], 0
    for f in faces:
        chunk.append(f); n += len(f)
        if n > 30000:
            pf = msp.add_polyface(dxfattribs={"layer": layer}); pf.append_faces(chunk); pf.optimize(); chunk, n = [], 0
    if chunk:
        pf = msp.add_polyface(dxfattribs={"layer": layer}); pf.append_faces(chunk); pf.optimize()


def _gelaende_polyface(msp, sz: Szene, tile: int = 120, step: int = 2):
    """Gelände als Polyface-Netze in Kacheln (gemeinsame Punkte, höchstens ~15 000 je Netz)"""
    from ezdxf.render import MeshBuilder
    xs, ys, z = sz.gelaende(step)   # 2-m-Raster: genau genug für den Lageplan, Datei bleibt handlich
    for r0 in range(0, len(ys) - 1, tile):
        for c0 in range(0, len(xs) - 1, tile):
            r1, c1 = min(r0 + tile, len(ys) - 1), min(c0 + tile, len(xs) - 1)
            m = MeshBuilder(); idx = {}
            for r in range(r0, r1 + 1):
                for c in range(c0, c1 + 1):
                    if not math.isnan(z[r, c]):
                        idx[(r, c)] = len(m.vertices); m.vertices.append((xs[c], ys[r], z[r, c]))
            for r in range(r0, r1):
                for c in range(c0, c1):
                    q = [idx.get(k) for k in ((r, c), (r, c + 1), (r + 1, c + 1), (r + 1, c))]
                    if None not in q:
                        m.faces.append(q)
            if m.faces:
                m.render_polyface(msp, dxfattribs={"layer": "GELAENDE"})


def modell_dxf(sz: Szene) -> bytes:
    doc = _dxf_doc(); msp = doc.modelspace()
    _gelaende_polyface(msp, sz)
    for g in sz.gebaeude():
        for key, layer in (("dach", "GEBAEUDE_DACH"), ("wand", "GEBAEUDE_WAND")):
            t = sz.tris(g, key)
            if len(t):
                _polyface(msp, [[tuple(p) for p in tri] for tri in t], layer)
    for f in sz.s.get("flurstuecke", []):
        flat = f.get("linie") or []
        pts = [sz.xyz(flat[i], flat[i + 1], flat[i + 2]) for i in range(0, len(flat), 3)]
        if len(pts) > 1:
            msp.add_polyline3d(pts, dxfattribs={"layer": "GRUNDSTUECK" if f.get("eigen") else "FLURSTUECKE"})
        if f.get("label"):
            x, y = f["label"]
            msp.add_text(f.get("nummer", ""), height=1.0, dxfattribs={"layer": "FLURSTUECKSNUMMERN"}).set_placement(
                sz.xyz(x, y, (flat[2] if flat else 0) + 0.2), align=_mc())
    for hl in sz.s.get("hoehenlinien", []):
        layer = "HOEHENLINIEN_HAUPT" if hl.get("haupt") else "HOEHENLINIEN"
        for flat in hl["linien"]:
            pts = [sz.xyz(flat[i], flat[i + 1], flat[i + 2]) for i in range(0, len(flat), 3)]
            if len(pts) > 1:
                msp.add_polyline3d(pts, dxfattribs={"layer": layer})
    x0, y0 = sz.xy(sz.s["gelaende"]["x0"], sz.s["gelaende"]["y0"] + 4)
    _info_text(msp, sz, x0, y0, sz.H)
    return _dxf_bytes(doc)


# ------------------------------------------------------------------ OBJ

def obj_zip(sz: Szene) -> bytes:
    v: list[str] = []
    f: list[str] = []
    n = 0

    def add(group: str, mat: str, polys):
        nonlocal n
        if not polys:
            return
        f.append(f"g {group}\nusemtl {mat}")
        for poly in polys:
            for p in poly:
                v.append(f"v {p[0]:.3f} {p[1]:.3f} {p[2]:.3f}")
            f.append("f " + " ".join(str(n + i + 1) for i in range(len(poly))))
            n += len(poly)

    add("Gelaende", "gelaende", sz.gelaende_quads())
    for g in sz.gebaeude():
        name = f"Gebaeude_{g['id']}"
        add(name + "_Dach", "dach", [list(map(tuple, t)) for t in sz.tris(g, "dach")])
        add(name + "_Wand", "wand", [list(map(tuple, t)) for t in sz.tris(g, "wand")])
    lage = "Projektnullpunkt" if sz.nullpunkt else "UTM EPSG:25832"
    head = (f"# Umgebungsmodell, Einheit Meter, Achsen x = Ost, y = Nord, z = Höhe (Z oben)\n"
            f"# Koordinaten: {lage}, Höhen m ü. NHN, Projektnullpunkt E {sz.E:.0f} N {sz.N:.0f}\nmtllib Umgebungsmodell.mtl\n")
    mtl = ("newmtl gelaende\nKd 0.80 0.86 0.74\n\nnewmtl dach\nKd 0.78 0.25 0.20\n\nnewmtl wand\nKd 0.92 0.92 0.92\n")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("Umgebungsmodell.obj", head + "\n".join(v) + "\n" + "\n".join(f) + "\n")
        z.writestr("Umgebungsmodell.mtl", mtl)
    return buf.getvalue()


# ------------------------------------------------------------------ IFC

def _guid():
    import ifcopenshell.guid
    return ifcopenshell.guid.compress(uuid.uuid4().hex)


def ifc(sz: Szene, schema: str, projekt: str) -> bytes:
    import ifcopenshell
    from pyproj import Transformer

    f = ifcopenshell.file(schema=schema)
    ifc4 = schema == "IFC4"
    now = int(time.time())
    person = f.create_entity("IfcPerson", FamilyName="Nutzer")
    org = f.create_entity("IfcOrganization", Name="umgebungsmodell-machbarkeitsstudie")
    po = f.create_entity("IfcPersonAndOrganization", ThePerson=person, TheOrganization=org)
    app = f.create_entity("IfcApplication", ApplicationDeveloper=org, Version="1", ApplicationFullName="umgebungsmodell-machbarkeitsstudie", ApplicationIdentifier="umgebungsmodell")
    oh = f.create_entity("IfcOwnerHistory", OwningUser=po, OwningApplication=app, ChangeAction="ADDED", CreationDate=now)
    if ifc4:
        oh.ChangeAction = "NOTDEFINED"

    def P(x, y, z=None):
        return f.create_entity("IfcCartesianPoint", Coordinates=(float(x), float(y)) if z is None else (float(x), float(y), float(z)))

    origin = P(0, 0, 0)
    zdir = f.create_entity("IfcDirection", DirectionRatios=(0.0, 0.0, 1.0))
    xdir = f.create_entity("IfcDirection", DirectionRatios=(1.0, 0.0, 0.0))
    ax = f.create_entity("IfcAxis2Placement3D", Location=origin, Axis=zdir, RefDirection=xdir)
    ctx = f.create_entity("IfcGeometricRepresentationContext", ContextIdentifier="Model", ContextType="Model",
                          CoordinateSpaceDimension=3, Precision=1e-5, WorldCoordinateSystem=ax,
                          TrueNorth=f.create_entity("IfcDirection", DirectionRatios=(0.0, 1.0)))
    body = f.create_entity("IfcGeometricRepresentationSubContext", ContextIdentifier="Body", ContextType="Model",
                           ParentContext=ctx, TargetView="MODEL_VIEW")
    units = f.create_entity("IfcUnitAssignment", Units=[
        f.create_entity("IfcSIUnit", UnitType="LENGTHUNIT", Name="METRE"),
        f.create_entity("IfcSIUnit", UnitType="AREAUNIT", Name="SQUARE_METRE"),
        f.create_entity("IfcSIUnit", UnitType="VOLUMEUNIT", Name="CUBIC_METRE"),
        f.create_entity("IfcSIUnit", UnitType="PLANEANGLEUNIT", Name="RADIAN"),
    ])
    project = f.create_entity("IfcProject", GlobalId=_guid(), OwnerHistory=oh, Name=projekt, RepresentationContexts=[ctx], UnitsInContext=units)

    # Georeferenzierung
    lon, lat = Transformer.from_crs(25832, 4326, always_xy=True).transform(sz.E, sz.N)

    def dms(a):
        s = 1 if a >= 0 else -1; a = abs(a)
        d = int(a); m = int((a - d) * 60); sec = (a - d - m / 60) * 3600
        return (s * d, s * m, s * int(sec), s * int(round((sec - int(sec)) * 1e6)))

    if ifc4:
        crs = f.create_entity("IfcProjectedCRS", Name="EPSG:25832", Description="ETRS89 / UTM zone 32N", GeodeticDatum="ETRS89",
                              VerticalDatum="DHHN2016", MapProjection="UTM", MapZone="32N",
                              MapUnit=f.create_entity("IfcSIUnit", UnitType="LENGTHUNIT", Name="METRE"))
        f.create_entity("IfcMapConversion", SourceCRS=ctx, TargetCRS=crs, Eastings=sz.E - sz.dx, Northings=sz.N - sz.dy,
                        OrthogonalHeight=0.0, XAxisAbscissa=1.0, XAxisOrdinate=0.0, Scale=1.0)

    def local_pl(rel=None):
        return f.create_entity("IfcLocalPlacement", PlacementRelTo=rel, RelativePlacement=f.create_entity("IfcAxis2Placement3D", Location=origin))

    site_pl = local_pl()
    site = f.create_entity("IfcSite", GlobalId=_guid(), OwnerHistory=oh, Name="Gelände", ObjectPlacement=site_pl,
                           CompositionType="ELEMENT", RefLatitude=dms(lat), RefLongitude=dms(lon), RefElevation=0.0)
    f.create_entity("IfcRelAggregates", GlobalId=_guid(), OwnerHistory=oh, RelatingObject=project, RelatedObjects=[site])

    def style(name, rgb):
        col = f.create_entity("IfcColourRgb", Red=rgb[0], Green=rgb[1], Blue=rgb[2])
        rend = f.create_entity("IfcSurfaceStyleRendering", SurfaceColour=col, ReflectanceMethod="NOTDEFINED")
        st = f.create_entity("IfcSurfaceStyle", Name=name, Side="BOTH", Styles=[rend])
        return st if ifc4 else f.create_entity("IfcPresentationStyleAssignment", Styles=[st])

    ST = {"gelaende": style("Gelände", (0.80, 0.86, 0.74)), "dach": style("Dach", (0.78, 0.25, 0.20)), "wand": style("Wand", (0.92, 0.92, 0.92))}

    def surface(polys, st):
        """Fläche aus Dreiecken/Vierecken: IFC4 als Dreiecksnetz, IFC2x3 als Flächenmodell"""
        if ifc4:
            pts, idx, key = [], [], {}
            for poly in polys:
                ii = []
                for p in poly:
                    k = (round(p[0], 3), round(p[1], 3), round(p[2], 3))
                    if k not in key:
                        key[k] = len(pts) + 1; pts.append(k)
                    ii.append(key[k])
                idx.append(ii[:3])
                if len(ii) == 4:
                    idx.append([ii[0], ii[2], ii[3]])
            item = f.create_entity("IfcTriangulatedFaceSet", Coordinates=f.create_entity("IfcCartesianPointList3D", CoordList=pts), CoordIndex=idx)
        else:
            faces = [f.create_entity("IfcFace", Bounds=[f.create_entity("IfcFaceOuterBound", Bound=f.create_entity("IfcPolyLoop", Polygon=[P(*p) for p in poly]), Orientation=True)])
                     for poly in polys]
            item = f.create_entity("IfcShellBasedSurfaceModel", SbsmBoundary=[f.create_entity("IfcOpenShell", CfsFaces=faces)])
        f.create_entity("IfcStyledItem", Item=item, Styles=[ST[st]])
        return item

    def shape(items, typ):
        rep = f.create_entity("IfcShapeRepresentation", ContextOfItems=body, RepresentationIdentifier="Body", RepresentationType=typ, Items=items)
        return f.create_entity("IfcProductDefinitionShape", Representations=[rep])

    typ = "Tessellation" if ifc4 else "SurfaceModel"
    site.Representation = shape([surface(sz.gelaende_quads(step=1 if ifc4 else 2), "gelaende")], typ)

    def pset(obj, name, props: dict):
        vals = []
        for k, v in props.items():
            if v is None or v == "":
                continue
            nv = f.create_entity("IfcReal", float(v)) if isinstance(v, (int, float)) else f.create_entity("IfcLabel", str(v))
            vals.append(f.create_entity("IfcPropertySingleValue", Name=k, NominalValue=nv))
        if vals:
            ps = f.create_entity("IfcPropertySet", GlobalId=_guid(), OwnerHistory=oh, Name=name, HasProperties=vals)
            f.create_entity("IfcRelDefinesByProperties", GlobalId=_guid(), OwnerHistory=oh, RelatedObjects=[obj], RelatingPropertyDefinition=ps)

    buildings = []
    for g in sz.gebaeude():
        items = [surface([list(map(tuple, t)) for t in sz.tris(g, k)], k) for k in ("dach", "wand") if len(sz.tris(g, k))]
        if not items:
            continue
        adr = None
        if g.get("adresse"):
            adr = f.create_entity("IfcPostalAddress", Purpose="SITE", AddressLines=[g["adresse"]], Country="Deutschland")
        bpl = local_pl(site_pl)
        bld = f.create_entity("IfcBuilding", GlobalId=_guid(), OwnerHistory=oh, Name=g.get("adresse") or g.get("funktion") or g["id"],
                              Description=g.get("funktion") or None, ObjectPlacement=bpl, CompositionType="ELEMENT", BuildingAddress=adr,
                              ElevationOfTerrain=float(g.get("hoehe_gelaende") or 0) or None)
        prx = f.create_entity("IfcBuildingElementProxy", GlobalId=_guid(), OwnerHistory=oh, Name="Gebäude (LoD2)", ObjectPlacement=local_pl(bpl),
                              Representation=shape(items, typ))
        f.create_entity("IfcRelContainedInSpatialStructure", GlobalId=_guid(), OwnerHistory=oh, RelatingStructure=bld, RelatedElements=[prx])
        pset(bld, "Umgebungsmodell", {
            "ALKIS-Kennzeichen": g.get("alkis"), "LoD2-ID": g["id"], "Funktion": g.get("funktion"),
            "Traufhoehe_NHN": g.get("traufe"), "Firsthoehe_NHN": g.get("first"), "Gelaende_NHN": g.get("hoehe_gelaende"),
            "Hoehe_ueber_Gelaende": g.get("hoehe_ueber_gelaende"), "Dachhoehe_Quelle": g.get("dachquelle"),
        })
        buildings.append(bld)
    if buildings:
        f.create_entity("IfcRelAggregates", GlobalId=_guid(), OwnerHistory=oh, RelatingObject=site, RelatedObjects=buildings)
    pset(site, "Umgebungsmodell", {"Koordinaten": "Projektnullpunkt" if sz.nullpunkt else "UTM EPSG:25832",
                                   "Projektnullpunkt_E": sz.E, "Projektnullpunkt_N": sz.N, "Hoehen": "m ü. NHN (DHHN2016)"})
    return f.to_string().encode("utf-8")


def export(scene: dict, hidden: list[str], fmt: str, nullpunkt: bool, projekt: str) -> bytes:
    sz = Szene(scene, hidden, nullpunkt)
    if fmt == "lageplan_dxf":
        return lageplan_dxf(sz)
    if fmt == "modell_dxf":
        return modell_dxf(sz)
    if fmt == "obj":
        return obj_zip(sz)
    if fmt in ("ifc4", "ifc2x3"):
        return ifc(sz, "IFC4" if fmt == "ifc4" else "IFC2X3", projekt)
    raise ValueError(fmt)


# ------------------------------------------------------------------ Zeichnung (Schnitt, Ansicht)

ZEICHNUNG_LAYER = {"GELAENDE": 3, "SCHNITT": 7, "ANSICHT": 8, "HOEHENTEXTE": 3, "BESCHRIFTUNG": 7, "RAHMEN": 9}


def zeichnung_dxf(body: dict) -> bytes:
    """Schnitt oder Ansicht als 2D-DXF: x = Lage entlang der Linie (m), y = Höhe m ü. NHN.

    body: {titel, linien: [{layer, pts: [[x, y], ...], closed}], texte: [{layer, x, y, h, text, mitte}]}
    """
    import ezdxf
    doc = ezdxf.new("R2010", setup=True)
    doc.units = 6
    doc.header["$INSUNITS"] = 6
    doc.header["$MEASUREMENT"] = 1
    for name, col in ZEICHNUNG_LAYER.items():
        doc.layers.add(name, color=col)
    msp = doc.modelspace()
    def layer(n):
        return n if n in ZEICHNUNG_LAYER else "0"
    for li in body.get("linien", [])[:200000]:
        pts = [(float(x), float(y)) for x, y in li.get("pts", [])]
        if len(pts) >= 2:
            msp.add_lwpolyline(pts, close=bool(li.get("closed")), dxfattribs={"layer": layer(li.get("layer"))})
    for t in body.get("texte", [])[:5000]:
        e = msp.add_text(str(t.get("text", "")), height=float(t.get("h", 0.5)), dxfattribs={"layer": layer(t.get("layer"))})
        e.set_placement((float(t["x"]), float(t["y"])),
                        align=ezdxf.enums.TextEntityAlignment.BOTTOM_CENTER if t.get("mitte") else ezdxf.enums.TextEntityAlignment.LEFT)
    if body.get("titel"):
        from ezdxf import bbox as _bb
        ext = _bb.extents(msp)
        x0, y0 = (ext.extmin.x, ext.extmin.y) if ext.has_data else (0, 0)
        msp.add_text(f"{body['titel']} · x = Lage entlang der Linie in m, y = Höhe m ü. NHN (DHHN2016)", height=0.8,
                     dxfattribs={"layer": "BESCHRIFTUNG", "insert": (x0, y0 - 3)})
    return _dxf_bytes(doc)
