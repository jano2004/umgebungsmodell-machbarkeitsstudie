# Plan: umgebungsmodell-machbarkeitsstudie

Stand nach Etappe 6 (18.12.2026). Fokus NRW, RLP-Adapter vorhanden.

## Architektur

```
Browser (Vue 3, Vite, Pinia, Three.js, Leaflet, SVG)
   │  nur http://localhost:8000/api/...
   ▼
FastAPI (Python 3.12)
   ├─ adapters/        je Bundesland ein Adapter, gemeinsame Schnittstelle (base.StateAdapter)
   ├─ geo/             Koordinaten, GML/CityGML/CityJSON, Gelände, Höhenlinien
   ├─ rules/           Abstandsflächen und Maß der Nutzung, ohne UI-Abhängigkeit, getestet
   │    └─ config/     NW.yaml, RP.yaml (Paragraf, Stand, Quelle, Werte)
   ├─ export/          DXF (ezdxf), IFC 4 / 2x3 (ifcopenshell), OBJ, PDF, CSV
   ├─ store/           SQLite (Projekte, Varianten, Baukörper), Dateicache data/cache
   └─ api/             Routen
```

Regeln:
- Geodienste fragt nur das Backend ab.
- Intern EPSG:25832, Meter, Höhen m ü. NHN (DHHN2016). Projektnullpunkt (E/N auf 10 m gerundet, H = tiefster Geländepunkt abgerundet) wird für Three.js und Exporte abgezogen.
- Fällt ein Dienst aus, kommt eine verständliche Meldung, der Rest bleibt nutzbar. Es werden nie Beispieldaten als echte Daten gezeigt.

## Ordnerstruktur

```
umgebungsmodell-machbarkeitsstudie/
├─ README.md                Start unter Windows und macOS
├─ start.py                 ein Befehl: Backend + Frontend + Browser
├─ backend/
│  ├─ requirements.txt
│  ├─ app/
│  │  ├─ main.py            FastAPI
│  │  ├─ cache.py
│  │  ├─ geocode.py
│  │  ├─ adapters/          base.py, common.py, nrw.py, rlp.py, __init__.py (Registrierung)
│  │  ├─ geo/
│  │  ├─ rules/
│  │  ├─ export/
│  │  └─ store/
│  ├─ scripts/probe.py      Etappe 1: Testabruf auf der Kommandozeile
│  └─ tests/
├─ frontend/
│  └─ src/
│     ├─ tools/registry.ts  zentrale Werkzeug-Registrierung (Menüleiste)
│     ├─ tools/umgebung/    Werkzeug 1
│     ├─ tools/studie/      Werkzeug 2
│     ├─ pages/             Projekte, Auswertung, Einstellungen
│     ├─ stores/            Pinia: Projekt, Bereich, Geodaten, Varianten
│     └─ three/             gemeinsame 3D-Darstellung
└─ docs/                    PLAN.md, datenquellen.md, abstandsflaechen-abgleich.md
```

## Datenmodell (SQLite)

- `project`: id, bezeichnung, bauaufgabe, adresse, bundesland, flurstueck (gemarkung, flur, nummer), bbox, nullpunkt, geaendert
- `variant`: id, project_id, name (A, B, …), baurecht (JSON), geaendert
- `body` (Baukörper): id, variant_id, name, typ, geometrie und Parameter (JSON)
- `hidden_building`: project_id, building_id (ausgeblendet für Abriss)
- `source_log`: project_id, quelle, url, abgerufen, lizenz

## Etappen

1. ✓ Datenabruf, Plan, Projektstruktur
2. ✓ Menüleiste, Projekte, Speicherung (FastAPI + SQLite, Vue-Gerüst, Startbefehl)
3. ✓ Umgebungsmodell: Karte (basemap.de, DOP), Bereich, Abruf mit Fortschritt, 3D
4. Exporte DXF/IFC/OBJ, Ansichten und Schnitte, Import-Checkliste Archicad/Vectorworks/Allplan
5. ✓ Machbarkeitsstudie: Baukörper, Regelmodul mit Tests, Live-Prüfung
6. ✓ Schnitt, Varianten, Auswertung mit PDF/CSV

## Offene Punkte

- Abstandsflächen-Abgleich: siehe docs/abstandsflaechen-abgleich.md. Die 7 Ergänzungen sind nach meinem Vorschlag umgesetzt, änderbar.
- Bestandsgebäude zählen in der Studie noch nicht als Körper, auf die eine Abstandsfläche fällt (nur neue Baukörper untereinander).
- Wortlaut des Gesetzes in die Regel-Konfiguration übernehmen (recht.nrw.de ist aus der Arbeitsumgebung bisher nicht erreichbar).
