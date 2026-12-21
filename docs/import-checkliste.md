# Import-Checkliste Archicad, Vectorworks, Allplan

Kurz abhaken, je Programm eine Spalte. Testprojekt: Umgebungsmodell abrufen, ein Gebäude ausblenden (Abbruch), dann alle fünf Exporte einmal **mit** und einmal **ohne** „Auf Projektnullpunkt verschieben“.

| # | Prüfpunkt | Archicad | Vectorworks | Allplan |
|---|---|---|---|---|
| 1 | Lageplan DXF öffnet ohne Fehlermeldung, Einheit **Meter** erkannt | ☐ | ☐ | ☐ |
| 2 | Layer vorhanden: FLURSTUECKE, FLURSTUECKSNUMMERN, GRUNDSTUECK, GEBAEUDE, ABBRUCHGEBAEUDE (gelb), HOEHENLINIEN, HOEHENLINIEN_HAUPT, HOEHENTEXTE | ☐ | ☐ | ☐ |
| 3 | Eine Strecke nachmessen (z. B. Grundstücksgrenze) = Länge laut Liegenschaftskarte | ☐ | ☐ | ☐ |
| 4 | Ohne Nullpunkt: Koordinaten sind UTM (E ≈ 3xx xxx, N ≈ 5 6xx xxx), Lage passt zu anderen amtlichen Daten | ☐ | ☐ | ☐ |
| 5 | Mit Nullpunkt: Grundstück liegt nahe 0/0, Info-Text nennt E/N des Nullpunkts | ☐ | ☐ | ☐ |
| 6 | 3D-Modell DXF: Gelände und Gebäude als Flächen (Polyface), Höhen in m ü. NHN, Layer GEBAEUDE_DACH / GEBAEUDE_WAND / GELAENDE | ☐ | ☐ | ☐ |
| 7 | 3D-Modell: ausgeblendetes Gebäude fehlt | ☐ | ☐ | ☐ |
| 8 | IFC 4 öffnet, Gelände ist Teil von IfcSite, jedes Gebäude ein eigenes Objekt | ☐ | ☐ | ☐ |
| 9 | IFC: Gebäude-Eigenschaften „Umgebungsmodell“ (ALKIS, Traufe, First, Gelände, Höhe über Gelände) und Adresse sichtbar | ☐ | ☐ | ☐ |
| 10 | IFC: Dach rot, Wand grau, Gelände grün | ☐ | ☐ | ☐ |
| 11 | IFC 4: Georeferenzierung erkannt (EPSG:25832, Map Conversion); Vermessungspunkt/Projektnullpunkt sitzt richtig | ☐ | ☐ | ☐ |
| 12 | IFC 2x3 öffnet (für ältere Versionen), Breiten-/Längengrad am Grundstück gesetzt | ☐ | ☐ | ☐ |
| 13 | OBJ (ZIP entpacken) öffnet, Z nach oben, Farben aus der MTL-Datei | ☐ | ☐ | ☐ |
| 14 | Schnitt-/Ansichts-DXF aus dem Umgebungsmodell öffnet; x = Lage entlang der Linie, y = Höhe m ü. NHN | ☐ | ☐ | ☐ |
| 15 | Dateigröße und Ladezeit vertretbar (3D-DXF bei 300 × 300 m ca. 10–12 MB) | ☐ | ☐ | ☐ |

Notizen (Programmversion, Importeinstellungen, Fehlermeldung wörtlich):

-
-

Hinweise für den Import:

- **Archicad:** DXF über „Ablage > Interoperabilität > Zusammenführen“ bzw. als Zeichnung platzieren; IFC über „Öffnen“ oder „Zusammenführen“, Übersetzer „Allgemeiner Übersetzer“. Bei UTM-Koordinaten „Projektursprung“ bzw. „Vermessungspunkt“ beachten, sonst liegt das Modell weit weg vom Ursprung.
- **Vectorworks:** DXF/DWG-Import mit Einheit Meter; bei großen Koordinaten die Georeferenzierung im Dokument aktivieren oder mit Nullpunkt exportieren. IFC über „Datei > Importieren > IFC“.
- **Allplan:** DXF über „Datei > Importieren > AutoCAD-Daten“, Einheit m; IFC 4 über „IFC-Import“. Bei UTM-Koordinaten die globale Verschiebung (Offset) beim Import prüfen.
