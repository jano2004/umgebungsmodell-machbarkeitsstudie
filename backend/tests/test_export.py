"""Export des Umgebungsmodells: Dateien entstehen und lassen sich wieder einlesen."""
import base64
import io
import zipfile

import numpy as np
import pytest

from app import export


def _b64(a) -> str:
    return base64.b64encode(np.asarray(a, dtype="<f4").tobytes()).decode()


def _box(x0, y0, x1, y1, z0, z1):
    """Quader als Dreiecke: Dach (oben) und Wände"""
    c = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    dach = [x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y0, z1, x1, y1, z1, x0, y1, z1]
    wand = []
    for i in range(4):
        (ax, ay), (bx, by) = c[i], c[(i + 1) % 4]
        wand += [ax, ay, z0, bx, by, z0, bx, by, z1, ax, ay, z0, bx, by, z1, ax, ay, z1]
    return dach, wand


@pytest.fixture
def scene():
    rows = cols = 21
    h = np.fromfunction(lambda r, c: 0.05 * c, (rows, cols), dtype=float)
    geb = []
    for i, (x, y) in enumerate([(-10, -10), (5, 0)]):
        d, w = _box(x, y, x + 8, y + 6, 0, 7)
        geb.append({"id": f"G{i}", "alkis": f"DENW{i}", "adresse": f"Musterstraße {i + 1}", "funktion": "Wohnhaus", "dachform": "1000",
                    "pruefen": False, "dachquelle": "LoD2", "hoehe_gelaende": 100.0, "traufe": 107.0, "first": 107.0,
                    "hoehe_ueber_gelaende": 7.0, "mitte": [x + 4, y + 3], "dach": _b64(d), "wand": _b64(w),
                    "umring": [[x, y], [x + 8, y], [x + 8, y + 6], [x, y + 6]]})
    return {
        "nullpunkt": {"E": 380000.0, "N": 5620000.0, "H": 100.0},
        "gelaende": {"cols": cols, "rows": rows, "cell": 2.0, "x0": -20.0, "y0": 20.0, "heights": _b64(h.ravel())},
        "gebaeude": geb,
        "flurstuecke": [{"id": "F1", "nummer": "12", "flur": "3", "gemarkung": "Muster", "eigen": True,
                         "linie": [-15, -15, 0, 15, -15, 0, 15, 15, 0, -15, 15, 0, -15, -15, 0],
                         "ring": [[[-15, -15], [15, -15], [15, 15], [-15, 15]]], "label": [0, 0]}],
        "hoehenlinien": [{"hoehe": 101.0, "haupt": True, "linien": [[x for k in range(8) for x in (-10, -20 + 5 * k, 1.0)]]}],
    }


def _dxf(data: bytes):
    import ezdxf
    return ezdxf.read(io.StringIO(data.decode("utf-8")))


@pytest.mark.parametrize("nullpunkt", [True, False])
def test_lageplan_dxf(scene, nullpunkt):
    doc = _dxf(export.export(scene, ["G1"], "lageplan_dxf", nullpunkt, "Test"))
    msp = doc.modelspace()
    layers = {e.dxf.layer for e in msp}
    assert {"GRUNDSTUECK", "GEBAEUDE", "ABBRUCHGEBAEUDE", "HOEHENLINIEN_HAUPT", "HOEHENTEXTE", "FLURSTUECKSNUMMERN"} <= layers
    assert doc.layers.get("ABBRUCHGEBAEUDE").color == 2      # gelb
    g = next(e for e in msp.query("LWPOLYLINE[layer=='GEBAEUDE']"))
    x = g.get_points()[0][0]
    assert (abs(x) < 100) == nullpunkt                        # UTM sonst


def test_modell_dxf_ohne_abbruch(scene):
    doc = _dxf(export.export(scene, ["G1"], "modell_dxf", True, "Test"))
    msp = doc.modelspace()
    assert len(msp.query("POLYLINE[layer=='GEBAEUDE_DACH']")) == 1
    assert len(msp.query("POLYLINE[layer=='GELAENDE']")) >= 1
    zs = [v.dxf.location.z for p in msp.query("POLYLINE[layer=='GEBAEUDE_DACH']") for v in p.vertices]
    assert max(zs) == pytest.approx(107.0)                    # Höhen in m ü. NHN


def test_obj(scene):
    z = zipfile.ZipFile(io.BytesIO(export.export(scene, [], "obj", True, "Test")))
    obj = z.read("Umgebungsmodell.obj").decode()
    assert "mtllib Umgebungsmodell.mtl" in obj and "g Gebaeude_G0_Dach" in obj and "g Gelaende" in obj
    assert "Umgebungsmodell.mtl" in z.namelist()


@pytest.mark.parametrize("schema", ["ifc4", "ifc2x3"])
def test_ifc(scene, schema, tmp_path):
    import ifcopenshell
    p = tmp_path / "m.ifc"
    p.write_bytes(export.export(scene, ["G1"], schema, False, "Test"))
    f = ifcopenshell.open(str(p))
    assert f.schema == ("IFC4" if schema == "ifc4" else "IFC2X3")
    blds = f.by_type("IfcBuilding")
    assert len(blds) == 1 and blds[0].BuildingAddress.AddressLines[0] == "Musterstraße 1"
    site = f.by_type("IfcSite")[0]
    assert site.RefLatitude and site.Representation
    if schema == "ifc4":
        mc = f.by_type("IfcMapConversion")[0]
        assert mc.Eastings == pytest.approx(0.0)              # UTM-Koordinaten: keine Verschiebung
        assert f.by_type("IfcProjectedCRS")[0].Name == "EPSG:25832"


def test_zeichnung_dxf():
    doc = _dxf(export.zeichnung_dxf({"titel": "Schnitt A", "linien": [{"layer": "SCHNITT", "pts": [[0, 100], [5, 100], [5, 107]], "closed": True},
                                                                      {"layer": "UNSINN", "pts": [[0, 0], [1, 1]]}],
                                     "texte": [{"layer": "HOEHENTEXTE", "x": 0, "y": 99, "h": 0.4, "text": "100,00", "mitte": True}]}))
    msp = doc.modelspace()
    assert len(msp.query("LWPOLYLINE[layer=='SCHNITT']")) == 1
    assert len(msp.query("LWPOLYLINE[layer=='0']")) == 1
    assert any(t.dxf.text == "100,00" for t in msp.query("TEXT"))
