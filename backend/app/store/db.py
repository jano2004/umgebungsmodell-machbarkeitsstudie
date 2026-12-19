"""SQLite-Speicher für Projekte, Varianten und Einstellungen.

Bewusst ohne ORM: wenige Tabellen, Detaildaten als JSON. Datei: data/app.sqlite
"""
from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Iterator

DB_PATH = Path(os.environ.get("UMG_DB", Path(__file__).resolve().parents[2] / "data" / "app.sqlite"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS project (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    bezeichnung TEXT NOT NULL,
    bauaufgabe  TEXT NOT NULL DEFAULT '',
    adresse     TEXT NOT NULL DEFAULT '',
    bundesland  TEXT NOT NULL,
    gemarkung   TEXT NOT NULL DEFAULT '',
    flur        TEXT NOT NULL DEFAULT '',
    flurstueck  TEXT NOT NULL DEFAULT '',
    data        TEXT NOT NULL DEFAULT '{}',   -- Punkt, Umgriff, Nullpunkt, Flurstücksgeometrie …
    erstellt    TEXT NOT NULL,
    geaendert   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS variant (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  INTEGER NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    data        TEXT NOT NULL DEFAULT '{}',   -- Baukörper, Baurecht
    geaendert   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS setting (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

DEFAULT_SETTINGS: dict[str, Any] = {
    "geschosshoehe_eg": 2.75,      # Rohbauhöhe EG in m
    "geschosshoehe_og": 2.75,      # Rohbauhöhe OG in m
    "lichte_hoehe_eg": 2.50,
    "lichte_hoehe_og": 2.50,
    "umgriff_m": 300,
}


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        yield con
        con.commit()
    finally:
        con.close()


def init() -> None:
    with connect() as con:
        con.executescript(SCHEMA)


# ------------------------------------------------------------------ Projekte

def _project(row: sqlite3.Row, n_variants: int | None = None) -> dict:
    d = dict(row)
    d["data"] = json.loads(d["data"])
    if n_variants is not None:
        d["varianten"] = n_variants
    return d


def list_projects() -> list[dict]:
    with connect() as con:
        rows = con.execute("""SELECT p.*, (SELECT COUNT(*) FROM variant v WHERE v.project_id = p.id) AS n
                              FROM project p ORDER BY p.geaendert DESC""").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        n = d.pop("n")
        d["data"] = json.loads(d["data"])
        d["varianten"] = n
        out.append(d)
    return out


def get_project(pid: int) -> dict | None:
    with connect() as con:
        r = con.execute("SELECT * FROM project WHERE id = ?", (pid,)).fetchone()
        if not r:
            return None
        n = con.execute("SELECT COUNT(*) FROM variant WHERE project_id = ?", (pid,)).fetchone()[0]
    return _project(r, n)


def create_project(p: dict) -> dict:
    t = now()
    with connect() as con:
        cur = con.execute(
            """INSERT INTO project (bezeichnung, bauaufgabe, adresse, bundesland, gemarkung, flur, flurstueck,
                                    data, erstellt, geaendert) VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (p["bezeichnung"], p.get("bauaufgabe", ""), p.get("adresse", ""), p["bundesland"],
             p.get("gemarkung", ""), p.get("flur", ""), p.get("flurstueck", ""),
             json.dumps(p.get("data", {}), ensure_ascii=False), t, t))
        pid = cur.lastrowid
        con.execute("INSERT INTO variant (project_id, name, data, geaendert) VALUES (?, 'A', '{}', ?)", (pid, t))
    return get_project(pid)


UPDATABLE = ("bezeichnung", "bauaufgabe")


DATA_KEYS = ("hoehen",)   # Felder, die in project.data liegen und vom Client geändert werden dürfen


def update_project(pid: int, fields: dict) -> dict | None:
    sets = {k: v for k, v in fields.items() if k in UPDATABLE}
    data = {k: v for k, v in fields.items() if k in DATA_KEYS}
    if data:
        with connect() as con:
            r = con.execute("SELECT data FROM project WHERE id = ?", (pid,)).fetchone()
            if r:
                d = json.loads(r["data"])
                d.update(data)
                con.execute("UPDATE project SET data = ?, geaendert = ? WHERE id = ?", (json.dumps(d, ensure_ascii=False), now(), pid))
    if sets:
        with connect() as con:
            con.execute(f"UPDATE project SET {', '.join(f'{k} = ?' for k in sets)}, geaendert = ? WHERE id = ?",
                        (*sets.values(), now(), pid))
    return get_project(pid)


def delete_project(pid: int) -> bool:
    with connect() as con:
        return con.execute("DELETE FROM project WHERE id = ?", (pid,)).rowcount > 0


def touch_project(con: sqlite3.Connection, pid: int) -> None:
    con.execute("UPDATE project SET geaendert = ? WHERE id = ?", (now(), pid))


# ------------------------------------------------------------------ Varianten

def list_variants(pid: int) -> list[dict]:
    with connect() as con:
        rows = con.execute("SELECT * FROM variant WHERE project_id = ? ORDER BY id", (pid,)).fetchall()
    return [{**dict(r), "data": json.loads(r["data"])} for r in rows]


def next_variant_name(existing: list[str]) -> str:
    i = 0
    while True:
        n, k = "", i
        while True:
            n = chr(65 + k % 26) + n
            k = k // 26 - 1
            if k < 0:
                break
        if n not in existing:
            return n
        i += 1


def create_variant(pid: int, copy_from: int | None = None) -> dict:
    names = [v["name"] for v in list_variants(pid)]
    t = now()
    with connect() as con:
        data = "{}"
        if copy_from is not None:
            r = con.execute("SELECT data FROM variant WHERE id = ? AND project_id = ?", (copy_from, pid)).fetchone()
            data = r["data"] if r else "{}"
        cur = con.execute("INSERT INTO variant (project_id, name, data, geaendert) VALUES (?,?,?,?)",
                          (pid, next_variant_name(names), data, t))
        touch_project(con, pid)
        r = con.execute("SELECT * FROM variant WHERE id = ?", (cur.lastrowid,)).fetchone()
    return {**dict(r), "data": json.loads(r["data"])}


def save_variant(pid: int, vid: int, data: dict) -> dict | None:
    with connect() as con:
        n = con.execute("UPDATE variant SET data = ?, geaendert = ? WHERE id = ? AND project_id = ?",
                        (json.dumps(data, ensure_ascii=False), now(), vid, pid)).rowcount
        if not n:
            return None
        touch_project(con, pid)
        r = con.execute("SELECT * FROM variant WHERE id = ?", (vid,)).fetchone()
    return {**dict(r), "data": json.loads(r["data"])}


def delete_variant(pid: int, vid: int) -> bool:
    with connect() as con:
        if con.execute("SELECT COUNT(*) FROM variant WHERE project_id = ?", (pid,)).fetchone()[0] <= 1:
            return False   # mindestens eine Variante bleibt
        ok = con.execute("DELETE FROM variant WHERE id = ? AND project_id = ?", (vid, pid)).rowcount > 0
        if ok:
            touch_project(con, pid)
        return ok


# ------------------------------------------------------------------ Einstellungen

def get_settings() -> dict:
    with connect() as con:
        rows = con.execute("SELECT key, value FROM setting").fetchall()
    s = dict(DEFAULT_SETTINGS)
    s.update({r["key"]: json.loads(r["value"]) for r in rows})
    return s


def save_settings(values: dict) -> dict:
    with connect() as con:
        for k, v in values.items():
            if k in DEFAULT_SETTINGS:
                con.execute("INSERT INTO setting (key, value) VALUES (?, ?) "
                            "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (k, json.dumps(v)))
    return get_settings()


def update_data(pid: int, data: dict) -> dict | None:
    """Ersetzt das JSON-Feld data eines Projekts (Bereich, Nullpunkt, ausgeblendete Gebäude …)."""
    with connect() as con:
        con.execute("UPDATE project SET data = ?, geaendert = ? WHERE id = ?",
                    (json.dumps(data, ensure_ascii=False), now(), pid))
    return get_project(pid)
