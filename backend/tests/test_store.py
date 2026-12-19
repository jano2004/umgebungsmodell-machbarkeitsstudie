from app.intake import _norm_nr
from app.store import db


def test_variant_names():
    assert db.next_variant_name([]) == "A"
    assert db.next_variant_name(["A", "B"]) == "C"
    assert db.next_variant_name([chr(65 + i) for i in range(26)]) == "AA"


def test_flurstueck_nummer_normalisiert():
    assert _norm_nr(" 0444 ") == "444"
    assert _norm_nr("12 / 03") == "12/3"


def test_projekt_und_varianten(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "t.sqlite")
    db.init()
    p = db.create_project({"bezeichnung": "Test", "bundesland": "NW", "data": {"x": 1}})
    assert p["varianten"] == 1
    v = db.create_variant(p["id"])
    assert v["name"] == "B"
    assert db.save_variant(p["id"], v["id"], {"koerper": []})["data"] == {"koerper": []}
    assert db.delete_variant(p["id"], v["id"])
    only = db.list_variants(p["id"])[0]
    assert not db.delete_variant(p["id"], only["id"])   # letzte Variante bleibt
    assert db.delete_project(p["id"])


def test_hoehenbegrenzung_am_projekt(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "t.sqlite")
    db.init()
    p = db.create_project({"bezeichnung": "Test", "bundesland": "NW", "data": {"x": 1}})
    h = {"gh_max": 9.5, "th_max": None, "bezug": "punkt", "bezugshoehe": 143.2, "bezug_text": "Straßenachse"}
    q = db.update_project(p["id"], {"hoehen": h, "data": {"x": 2}})
    assert q["data"] == {"x": 1, "hoehen": h}   # übrige Projektdaten bleiben, data selbst ist nicht änderbar
