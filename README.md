# umgebungsmodell-machbarkeitsstudie

Lokale Web-App für Architekturbüros: Umgebungsmodell aus amtlichen Geodaten und
Machbarkeitsstudie mit Abstandsflächenprüfung. Läuft komplett auf dem eigenen
Rechner, ohne Login, ohne Cloud, ohne kostenpflichtige API.

## Download

| Version | Stand | Mac | Windows |
|---|---|---|---|
| **0.13.0** (aktuell) | 21.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.13.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.13.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.12.0 | 21.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.12.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.12.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.11.0 | 21.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.11.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.11.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.10.0 | 21.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.10.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.10.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.9.0 | 20.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.9.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.9.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.8.1 | 20.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.8.1/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.8.1/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.8.0 | 20.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.8.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.8.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.7.1 | 19.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.7.1/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.7.1/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.7.0 | 19.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.7.0/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.7.0/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.6.2 | 19.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.6.2/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.6.2/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.6.1 | 18.12.2026 | [Mac herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.6.1/umgebungsmodell-machbarkeitsstudie-mac.zip) | [Windows herunterladen](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/releases/download/v0.6.1/umgebungsmodell-machbarkeitsstudie-windows.zip) |
| 0.6.0 | 18.12.2026 | [ZIP (beide)](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/archive/refs/tags/v0.6.0.zip) | [ZIP (beide)](https://github.com/jano2004/umgebungsmodell-machbarkeitsstudie/archive/refs/tags/v0.6.0.zip) |

**Neu in 0.13.0:** Export und Zeichnungen im Umgebungsmodell. Lageplan als DXF (2D, Layer für Flurstücke, Nummern, Gebäude, Abbruchgebäude in Gelb, Höhenlinien und Höhentexte), 3D-Modell als DXF, IFC 4, IFC 2x3 und OBJ, wahlweise auf den Projektnullpunkt verschoben oder in UTM, Höhen immer m ü. NHN. IFC mit Gelände am Grundstück (IfcSite), jedem Gebäude als eigenem Objekt mit Adresse und Höhen, getrennten Farben für Dach und Wand und Georeferenzierung. Neu ist auch „Schnittlinie zeichnen“ auf der Karte oder eine Ansicht von N/O/S/W: Geschnittenes kräftig, Hintergrund blass, Bildtiefe, Blickrichtung umkehren, verdeckte Kanten ausblenden, Firsthöhe, Traufhöhe und Höhe über Gelände je Gebäude, Geländehöhen alle 10 m, Zoomen, Verschieben und Export als DXF. Im PDF der Auswertung lassen sich Kennwerte und Teile (3D-Bild, Schnitt, Straßenansicht, Geschosse, Prüfergebnis) per Checkbox abwählen, mit „Alle auswählen / Alle abwählen“. Für den Import in Archicad, Vectorworks und Allplan gibt es eine Checkliste: [docs/import-checkliste.md](docs/import-checkliste.md).

**Neu in 0.12.0:** Baukörper parallel zu einer Grundstücksgrenze ausrichten. Die Grenzen sind im 3D nummeriert (G1, G2, …), im Panel steht neben der Drehung die Auswahl „Parallel zu Grenze“ mit Länge, Richtung und Kennzeichen „Straße“. „↻ 90°“ legt stattdessen die Breite parallel. Neue Baukörper stehen automatisch parallel zur Straße. Bögen an der Straße werden zu einer Kante zusammengefasst.

**Neu in 0.11.0:** Abstandsflächen von Bestandsgebäuden. Gebäude aus dem amtlichen 3D-Modell, die auf dem Grundstück bleiben, bekommen eigene Abstandsflächen (blau, ab Traufe). Die App meldet, wenn sich Abstandsflächen von Entwurf und Bestand überdecken, wenn eine Abstandsfläche auf dem anderen Gebäude liegt oder der Entwurf auf dem Bestand steht. Reicht der Bestand selbst über die Grenze, erscheint ein Prüfhinweis (Bestandsschutz). Der Bestand zählt mit geschätzten Geschossen in GRZ und GFZ und steht getrennt in Panel, Auswertung, CSV und PDF. Abriss wie bisher: Gebäude im Umgebungsmodell ausblenden.

**Neu in 0.10.0:** Dach- und Staffelgeschoss als Nicht-Vollgeschoss planen. Für Staffel- und Dachgeschoss zeigt die App, wie viel Fläche 2,30 m lichte Höhe hat, im Verhältnis zum Geschoss darunter, mit der Grenze 3/4 nach § 2 Abs. 6 BauO NRW. Wird es ein Vollgeschoss, schlägt sie beim Staffelgeschoss den nötigen Rücksprung vor (je Seite, mit einem Klick übernehmen) und nennt beim Dachgeschoss den größten Kniestock. Das Dachgeschoss hat jetzt einen Kniestock und eine Firsthöhe, die Neigung rechnet die App daraus. Traufe und First lassen sich aus der Nachbarbebauung im Umkreis vorschlagen (Median der Häuser mit geneigtem Dach) und danach frei verschieben.

**Neu in 0.9.0:** Maximale Bebauungshöhe je Grundstück. Gebäudehöhe (höchster Punkt) und Wandhöhe höchstens, wahlweise in m ü. NHN, über einem Bezugspunkt oder über dem Gelände. Die Werte gelten für alle Varianten und alle Baukörper. Die App zeigt die Grenze als rote Fläche in 3D und als Linie in Schnitt und Ansicht, meldet Überschreitungen als Verstoß und zeigt, wie viel Luft nach oben bleibt. Auch in Auswertung, CSV und PDF. Ohne Bebauungsplan-Wert vergleicht die App mit dem höchsten Nachbarhaus im Umkreis von 50 m (Einfügen nach § 34 BauGB) und zeigt die Grenze in Orange, sobald der Entwurf höher ist.

**Neu in 0.8.1:** Höhenverschiebung im Schnitt. Den Baukörper im Schnitt einfach senkrecht ziehen, um ±0,00 zu heben oder zu senken. Beim Ziehen zeigt die App die neue Höhe in m ü. NHN und die Verschiebung, Wandhöhen und Abstandsflächen rechnen sofort mit. Unter ±0,00 steht die Höhe über dem Gelände.

**Neu in 0.8.0:** Nachbarbebauung in Schnitten und Ansichten. Nachbarhäuser, die die Schnittlinie trifft, werden exakt aus den amtlichen LoD2-Daten geschnitten, die Bebauung dahinter erscheint blass. Neue Ansicht mit Höhenkoten (OK Wand, First, ±0,00 und First/Traufe der Nachbarn), Gelände und Grundstücksgrenzen. Blicktiefe wählbar (aus, 15, 30, 60, 100 m). Auswertung und PDF enthalten zusätzlich eine Straßenansicht je Variante.

**Neu in 0.7.1:** Kellergeschoss mit eigenem Grundriss (je Wand größer oder kleiner als das Haus). Die App zeigt, ob es nach § 2 Abs. 5 BauO NRW Keller bleibt oder oberirdisch wird, wie weit die Kellerwände aus dem Gelände ragen, und rechnet die Unterbauung außerhalb des Hauses in die GRZ mit Nebenanlagen (§ 19 Abs. 4 BauNVO). Abstandsflächen werden sofort rot, sobald ein Stück über eine Nachbargrenze ragt. Ziehen in 3D und Schnitt deutlich flüssiger.

**Neu in 0.7.0:** Geschosse einzeln planen. Jeder Baukörper hat eine Geschossliste (UG, EG, OGs, Staffel- oder Dachgeschoss) mit eigener Höhe, das Staffelgeschoss mit Rücksprung je Wand. Vollgeschoss-Prüfung nach BauO NRW, Geschossflächen je Geschoss in Auswertung, CSV und PDF. Alte Projekte werden automatisch umgewandelt.

## Machbarkeitsstudie bedienen

- Baukörper ziehen: verschieben, mit gedrückter Umschalttaste nur entlang der Körperachsen.
- Schwarze Würfel an den Wänden: Länge bzw. Breite ändern. Kugel: drehen (Umschalt: 15°-Schritte).
- Ausrichten: im Panel „Parallel zu Grenze“ wählen (Nummern G1, G2, … stehen im 3D an den Grenzen),
  „↻ 90°“ dreht um 90°. Neue Baukörper stehen parallel zur Straße.
- Kegel über dem Dach: Wandhöhe ziehen. Grüner Würfel: ±0,00 heben oder senken.
- Geschosse im Panel des Baukörpers: „+ Geschoss“, „+ Keller“, „+ Staffel“, „+ Dachgeschoss“, je Geschoss
  Rohbauhöhe und lichte Höhe. Staffelgeschoss mit Rücksprung je Wand, Dachgeschoss mit Aufbau für
  Boden und Dach. Die Wandhöhe ergibt sich aus den Geschossen.
- Staffel- und Dachgeschoss: Der Balken unter der Geschossliste zeigt den Anteil der Fläche mit 2,30 m lichter
  Höhe am Geschoss darunter (Strich = 3/4). Beim Staffelgeschoss „übernehmen“ setzt den nötigen Rücksprung.
  Dachgeschoss: Kniestock und Firsthöhe über DG-Fußboden eingeben, die Neigung ergibt sich. „Traufe und First
  aus Nachbarn vorschlagen“ nimmt den Median der Nachbarhäuser mit geneigtem Dach im Umkreis.
- Keller: Grundriss je Wand größer (+) oder kleiner (−) als das Haus. Angezeigt werden Keller/oberirdisch
  (Deckenoberkante über Gelände), freiliegende Kellerwände je Seite und die Unterbauung (GRZ II).
- Rückgängig/Wiederholen: Strg/⌘ + Z, Strg/⌘ + Umschalt + Z. Entf löscht den gewählten Körper.
- Schnitt (mittlere Spalte): quer, längs oder Nord/Ost/Süd/West durch den gewählten Körper, auch im eigenen
  Fenster. Körper im Schnitt ziehen: waagerecht verschiebt ihn entlang der Schnittlinie, senkrecht hebt oder
  senkt er ±0,00 (in 1-cm-Schritten, bei kleinem Maßstab 5 cm). Die ersten Pixel entscheiden die Richtung,
  mit Umschalttaste frei in beide Richtungen. Das grüne Dreieck hebt ±0,00 weiterhin direkt.
- Schnitt oder Ansicht oben in der Leiste umschalten. „Tiefe“ legt fest, wie weit die Bebauung hinter der
  Ebene gezeigt wird. Die Ansicht liegt 1 m vor dem Grundstück und zeigt alles dahinter.
- Maximale Bebauungshöhe im Reiter Baurecht: Bezug (m ü. NHN, über Bezugspunkt oder über Gelände), Gebäudehöhe
  und Wandhöhe höchstens. Gilt für das ganze Grundstück, also für alle Varianten. Beim Baukörper steht, wie viel
  Luft bis zur Grenze bleibt. Ohne Eintrag gilt das höchste Nachbarhaus im Umkreis als Orientierung (Hinweis,
  Verstoß oder aus, Umkreis einstellbar).
- Ebenen in 3D: Abstandsflächen, Nachbarn, Flurstücke, Höhenlinien, Luftbild, Schatten (schematische Sonne).
- Auswertung: Varianten nebeneinander, Export als CSV (Excel, deutsches Zahlenformat) und PDF. Was ins PDF
  kommt, steuern die Checkboxen vor jedem Kennwert und die Leiste „Im PDF“ (Alle auswählen / Alle abwählen).
- Umgebungsmodell, Export: Lageplan DXF, 3D-Modell DXF, IFC 4, IFC 2x3, OBJ. „Auf Projektnullpunkt verschieben“
  aus = UTM-Koordinaten (EPSG:25832). Import prüfen mit [docs/import-checkliste.md](docs/import-checkliste.md).
- Umgebungsmodell, Ansicht/Schnitt: „Schnittlinie zeichnen“ und auf der Karte von A nach A′ ziehen (Blick nach
  links, Pfeile auf der Karte) oder „Ansicht von N/O/S/W“. Die Zeichnung erscheint unter dem 3D-Modell;
  Mausrad zoomt, Ziehen verschiebt, Doppelklick passt ein, „Export DXF“ speichert sie.
- Gespeichert wird automatisch. „Neue Variante“ kopiert die aktuelle Variante.
- Bestandsgebäude auf dem Grundstück im Umgebungsmodell per Klick ausblenden (Abriss), dann fehlen
  sie auch in der Studie. Nicht ausgeblendete Gebäude auf dem Grundstück gelten als Bestand: Abstandsflächen
  in Blau, Abschnitt „Bestand auf dem Grundstück“ im Panel, GRZ und GFZ mit Bestand.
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

## Hinweis

Vorprüfung, ersetzt keinen bauordnungsrechtlichen Nachweis.
Geodaten: © Geobasis NRW (dl-de/zero-2-0); ©GeoBasis-DE / LVermGeoRP (dl-de/by-2-0);
Adresssuche © OpenStreetMap-Mitwirkende (ODbL).

## Lizenz

Der Programmcode steht unter der [MIT-Lizenz](LICENSE). Die Geodaten gehören nicht dazu: Sie werden
beim Nutzer direkt von den Diensten der Länder abgerufen und unterliegen deren Lizenzen (siehe oben).
