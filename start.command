#!/bin/bash
# Startet umgebungsmodell-machbarkeitsstudie auf dem Mac (Doppelklick im Finder).
cd "$(dirname "$0")"
if command -v python3.12 >/dev/null 2>&1; then PY=python3.12; else PY=python3; fi
"$PY" start.py "$@" || { echo; echo "Start fehlgeschlagen. Ist Python 3.12 installiert? (brew install python@3.12)"; read -r -p "Enter zum Schließen"; }
