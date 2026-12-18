"""Dateicache für Geodaten-Abrufe.

Antworten werden unter data/cache/<sha1>.bin abgelegt, Metadaten daneben als
.json (URL, Abrufzeit). Große Kacheln (DGM, LoD2) werden gestreamt.
"""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime
from pathlib import Path

import httpx

CACHE_DIR = Path(os.environ.get("UMG_CACHE_DIR", Path(__file__).resolve().parents[1] / "data" / "cache"))
USER_AGENT = "umgebungsmodell-machbarkeitsstudie/0.1 (lokale Anwendung)"
TIMEOUT = httpx.Timeout(120.0, connect=20.0)


def _key(url: str, params: dict | None) -> str:
    raw = url + "?" + "&".join(f"{k}={params[k]}" for k in sorted(params or {}))
    return hashlib.sha1(raw.encode()).hexdigest()


def _json_ok(path: Path) -> bool:
    try:
        json.loads(path.read_bytes())
        return True
    except ValueError:
        return False


def cached_get(url: str, params: dict | None = None, *, refresh: bool = False,
               max_age_days: float | None = 30, json_check: bool = False, attempts: int = 3) -> Path:
    """Lädt eine URL (mit Cache) und gibt den Pfad zur Datei zurück.

    json_check: Antwort muss vollständiges JSON sein. Abgebrochene Antworten
    (kommt beim LoD2-Dienst NRW vor) werden nicht im Cache behalten und bis zu
    dreimal neu geladen."""
    if json_check:
        for _ in range(attempts):
            body = _cached_get(url, params, refresh=refresh, max_age_days=max_age_days)
            if _json_ok(body):
                return body
            body.unlink(missing_ok=True)
            (body.with_suffix(".json")).unlink(missing_ok=True)
            refresh = True
        raise ValueError("Der Dienst lieferte wiederholt eine unvollständige Antwort. Bitte später erneut abrufen.")
    return _cached_get(url, params, refresh=refresh, max_age_days=max_age_days)


def _cached_get(url: str, params: dict | None = None, *, refresh: bool = False,
                max_age_days: float | None = 30) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    k = _key(url, params)
    body, meta = CACHE_DIR / f"{k}.bin", CACHE_DIR / f"{k}.json"
    if body.exists() and meta.exists() and not refresh:
        m = json.loads(meta.read_text())
        age = (datetime.now() - datetime.fromisoformat(m["fetched_at"])).days
        if max_age_days is None or age <= max_age_days:
            return body
    tmp = body.with_suffix(".part")
    with httpx.stream("GET", url, params=params, timeout=TIMEOUT,
                      headers={"User-Agent": USER_AGENT}, follow_redirects=True) as r:
        r.raise_for_status()
        n = 0
        with open(tmp, "wb") as f:
            for chunk in r.iter_bytes(1 << 20):
                f.write(chunk); n += len(chunk)
        cl = r.headers.get("content-length")
        if cl and r.headers.get("content-encoding") in (None, "identity") and int(cl) != n:
            tmp.unlink(missing_ok=True)
            raise ValueError(f"Antwort unvollständig ({n} von {cl} Byte)")
    tmp.replace(body)
    meta.write_text(json.dumps({"url": url, "params": params,
                                "fetched_at": datetime.now().isoformat()}))
    return body


def known_failure(url: str, params: dict | None, max_age_days: float = 7) -> bool:
    """Wurde diese Anfrage kürzlich als fehlerhaft gemerkt?"""
    f = CACHE_DIR / f"{_key(url, params)}.fehler"
    if not f.exists():
        return False
    age = (datetime.now() - datetime.fromisoformat(f.read_text().strip())).days
    return age <= max_age_days


def remember_failure(url: str, params: dict | None) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    (CACHE_DIR / f"{_key(url, params)}.fehler").write_text(datetime.now().isoformat())


def fetched_at(url: str, params: dict | None = None) -> datetime | None:
    meta = CACHE_DIR / f"{_key(url, params)}.json"
    if meta.exists():
        return datetime.fromisoformat(json.loads(meta.read_text())["fetched_at"])
    return None
