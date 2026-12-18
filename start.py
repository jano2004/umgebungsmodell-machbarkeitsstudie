#!/usr/bin/env python3
"""Startet die App mit einem Befehl.

    macOS:   python3.12 start.py
    Windows: py -3.12 start.py

Beim ersten Start wird backend/.venv angelegt und die Python-Pakete werden
installiert. Ist Node.js vorhanden und hat sich die Oberfläche geändert, wird
sie neu gebaut; sonst wird die mitgelieferte, fertig gebaute Oberfläche
(frontend/dist) verwendet. Danach öffnet sich der Browser.

Optionen:
    --dev      Entwicklungsmodus mit Vite (Hot Reload) auf Port 5173
    --port N   Port des Backends (Standard 8000)
"""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
VENV = BACKEND / ".venv"
WIN = os.name == "nt"
PY = VENV / ("Scripts/python.exe" if WIN else "bin/python")


def say(msg: str) -> None:
    print(f"[start] {msg}", flush=True)


def ensure_python() -> None:
    if sys.version_info < (3, 12):
        say(f"Python 3.12 oder neuer nötig, gefunden {sys.version.split()[0]}. Siehe README.")
        sys.exit(1)
    if not PY.exists():
        say("Lege Python-Umgebung an (backend/.venv) …")
        subprocess.check_call([sys.executable, "-m", "venv", str(VENV)])
    req = BACKEND / "requirements.txt"
    stamp = VENV / ".requirements.sha1"
    h = hashlib.sha1(req.read_bytes()).hexdigest()
    if not stamp.exists() or stamp.read_text() != h:
        say("Installiere Python-Pakete (beim ersten Mal einige Minuten) …")
        subprocess.check_call([str(PY), "-m", "pip", "install", "-q", "--upgrade", "pip"])
        subprocess.check_call([str(PY), "-m", "pip", "install", "-q", "-r", str(req)])
        stamp.write_text(h)


def newest(path: Path) -> float:
    return max((p.stat().st_mtime for p in path.rglob("*") if p.is_file()), default=0)


def ensure_frontend(dev: bool) -> str | None:
    npm = shutil.which("npm.cmd" if WIN else "npm") or shutil.which("npm")
    dist = FRONTEND / "dist" / "index.html"
    marker = FRONTEND / "node_modules" / ".package-lock.json"
    lock = FRONTEND / "package-lock.json"
    if npm and (not marker.exists() or lock.stat().st_mtime > marker.stat().st_mtime):
        say("Installiere Oberflächen-Pakete (npm install) …")
        try:
            subprocess.check_call([npm, "install", "--no-fund", "--no-audit"], cwd=FRONTEND)
        except subprocess.CalledProcessError:
            say("npm install fehlgeschlagen, verwende die mitgelieferte Oberfläche.")
            npm = None
    if dev:
        if not npm:
            say("Für --dev wird Node.js benötigt.")
            sys.exit(1)
        return npm
    src_time = max(newest(FRONTEND / "src"), (FRONTEND / "index.html").stat().st_mtime)
    if npm and (not dist.exists() or src_time > dist.stat().st_mtime):
        say("Baue Oberfläche …")
        try:
            subprocess.check_call([npm, "run", "build"], cwd=FRONTEND)
        except subprocess.CalledProcessError:
            if not dist.exists():
                raise
            say("Bauen fehlgeschlagen, verwende die mitgelieferte Oberfläche (frontend/dist).")
    if not dist.exists():
        say("Keine gebaute Oberfläche gefunden und Node.js fehlt. Bitte Node.js installieren (siehe README).")
        sys.exit(1)
    return npm


def wait_and_open(url: str, health: str) -> None:
    for _ in range(120):
        try:
            urllib.request.urlopen(health, timeout=1)
            say(f"Bereit: {url}  (Beenden mit Strg+C)")
            webbrowser.open(url)
            return
        except Exception:  # noqa: BLE001
            time.sleep(0.5)
    say("Backend antwortet nicht. Bitte die Meldungen oben prüfen.")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dev", action="store_true")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()

    ensure_python()
    npm = ensure_frontend(a.dev)

    procs = [subprocess.Popen([str(PY), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
                               "--port", str(a.port)], cwd=BACKEND)]
    url = f"http://127.0.0.1:{a.port}"
    if a.dev:
        procs.append(subprocess.Popen([npm, "run", "dev"], cwd=FRONTEND))
        url = "http://127.0.0.1:5173"
    if not a.no_browser:
        threading.Thread(target=wait_and_open, args=(url, f"http://127.0.0.1:{a.port}/api/health"), daemon=True).start()
    try:
        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            if p.poll() is None:
                p.terminate()
        say("Beendet.")


if __name__ == "__main__":
    main()
