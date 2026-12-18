# umgebungsmodell-machbarkeitsstudie

Lokale Web-App für Architekturbüros: Umgebungsmodell aus amtlichen Geodaten und
Machbarkeitsstudie mit Abstandsflächenprüfung. Läuft komplett auf dem eigenen
Rechner, ohne Login, ohne Cloud, ohne kostenpflichtige API.

**Stand: Etappe 6** – Projekte, Speicherung, Umgebungsmodell (Karte, Bereich, Geodatenabruf, 3D),
Machbarkeitsstudie (Baukörper in 3D und im Schnitt, Abstandsflächen und Maß der Nutzung live geprüft,
Varianten) und Auswertung (Variantenvergleich, Export PDF/CSV). Exporte DXF/IFC/OBJ, Ansichten und
Schnitte des Umgebungsmodells (Etappe 4) folgen.

## Machbarkeitsstudie bedienen

- Baukörper ziehen: verschieben, mit gedrückter Umschalttaste nur entlang der Körperachsen.
- Schwarze Würfel an den Wänden: Länge bzw. Breite ändern. Kugel: drehen (Umschalt: 15°-Schritte).
- Kegel über dem Dach: Wandhöhe ziehen. Grüner Würfel: ±0,00 heben oder senken.
- Rückgängig/Wiederholen: Strg/⌘ + Z, Strg/⌘ + Umschalt + Z. Entf löscht den gewählten Körper.
- Schnitt (mittlere Spalte): quer, längs oder Nord/Ost/Süd/West durch den gewählten Körper, auch im eigenen
  Fenster. Körper im Schnitt waagerecht ziehen, grünes Dreieck hebt ±0,00.
- Ebenen in 3D: Abstandsflächen, Nachbarn, Flurstücke, Höhenlinien, Luftbild, Schatten (schematische Sonne).
- Auswertung: Varianten nebeneinander, Export als CSV (Excel, deutsches Zahlenformat) und PDF.
- Gespeichert wird automatisch. „Neue Variante“ kopiert die aktuelle Variante.
- Bestandsgebäude auf dem Grundstück im Umgebungsmodell per Klick ausblenden (Abriss), dann fehlen
  sie auch in der Studie.
- Prüfregeln: `frontend/src/rules/config/NW.json` und `RP.json`, Rechenkern `frontend/src/rules/engine.ts`,
  Tests: `cd frontend && npm test`.
Plan: [docs/PLAN.md](docs/PLAN.md), Datenquellen: [docs/datenquellen.md](docs/datenquellen.md).

## Voraussetzungen

- Python 3.12 (macOS: `brew install python@3.12`, Windows: python.org, „Add to PATH“ anhaken)
- Node.js 20 oder neuer nur, wenn du an der Oberfläche selbst etwas änderst. Die fertig gebaute
  Oberfläche liegt in `frontend/dist` bei.

## Starten (ein Befehl)

macOS:

```bash
cd ~/Documents/GitHub/umgebungsmodell-machbarkeitsstudie
python3.12 start.py
```

Windows (PowerShell oder Eingabeaufforderung):

```powershell
cd C:\Pfad\zu\umgebungsmodell-machbarkeitsstudie
py -3.12 start.py
```

Beim ersten Start legt `start.py` die Python-Umgebung `backend/.venv` an und installiert die Pakete
(einige Minuten). Danach öffnet sich der Browser unter http://127.0.0.1:8000. Beenden mit Strg+C.
Projekte liegen in `backend/data/app.sqlite`, abgerufene Geodaten in `backend/data/cache/`.

Für Arbeiten an der Oberfläche: `python3.12 start.py --dev` (Vite mit Hot Reload auf Port 5173).

## Einrichten von Hand (optional)

macOS / Linux:

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Windows (PowerShell):

```powershell
cd backend
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

## Etappe 1: Testabruf

```bash
python scripts/probe.py "Im Wiesengrund 48, 53639 Königswinter" --out ../out/nrw
```

Ergebnis in `out/nrw/`: `summary.json`, `lageplan.png`, `modell3d.png`.
Abgerufene Daten liegen im Cache unter `backend/data/cache/` und werden beim
nächsten Lauf nicht erneut geladen.

Tests: `python -m pytest`

## Hinweis

Vorprüfung, ersetzt keinen bauordnungsrechtlichen Nachweis.
Geodaten: © Geobasis NRW (dl-de/zero-2-0); ©GeoBasis-DE / LVermGeoRP (dl-de/by-2-0);
Adresssuche © OpenStreetMap-Mitwirkende (ODbL).
