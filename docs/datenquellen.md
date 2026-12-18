# Datenquellen (geprüft am 18.12.2026)

Alle Dienste wurden per GetCapabilities oder Testabruf geprüft. Keine URL ist geraten.

## Nordrhein-Westfalen (Fokus)

| Datensatz | Dienst | Format | Lizenz |
|---|---|---|---|
| Flurstücke, Gebäudeumringe | WFS `https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht` (WFS 2.0, `ave:Flurstueck`, `ave:GebaeudeBauwerk`) | GML 3.2, EPSG:25832 | dl-de/zero-2-0 |
| 3D-Gebäude LoD2 | OGC API Features `https://ogc-api.nrw.de/3dg/v1/collections/building/items` | CityJSON (auch CityGML, glb) | dl-de/zero-2-0 |
| Gelände DGM1 | Kacheln 1 × 1 km `https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/` (Verzeichnis `index.json`) | GeoTIFF, 1 m, EPSG:25832, DHHN2016 | dl-de/zero-2-0 |
| Gelände (Alternative) | WCS `https://www.wcs.nrw.de/geobasis/wcs_nw_dgm` | – | dl-de/zero-2-0 |
| Luftbild | WMS `https://www.wms.nrw.de/geobasis/wms_nw_dop`, Layer `nw_dop_rgb` | WMS 1.3.0 | dl-de/zero-2-0 |

Besonderheiten NRW:
- Die OGC API nimmt den Parameter `crs` nicht an (Apache antwortet 400). Lage kommt in CRS84 und wird im Backend nach EPSG:25832 umgerechnet. Die Höhen sind laut Abgleich mit dem DGM1 bereits Normalhöhen (Abweichung Bodenpunkt zu DGM 0,08 bis 0,15 m) und bleiben unverändert.
- Jedes LoD2-Gebäude trägt `datenquelleDachhoehe`. Werte laut AdV-Produktstandard: 1000 Laserscanning, 2000 aus Geschosszahl, 3000 Standardhöhe, 4000 Photogrammetrie manuell, 5000 Photogrammetrie automatisch, 6000 manuell. Alles außer 1000 (und fehlende Angaben) wird orange als „vor Verwendung prüfen“ markiert.
- Jedes LoD2-Gebäude verweist auf seine ALKIS-Gebäude-ID (`externalReferences`), damit lassen sich Adresse und Umring zuordnen.

## Rheinland-Pfalz (Adapter vorhanden, nicht weiter ausgebaut)

| Datensatz | Dienst | Lizenz |
|---|---|---|
| Flurstücke, Gebäude | WFS „WFS RP ALKIS Vereinfacht“, Geoportal-Registry 519, Backend `https://geo5.service24.rlp.de/wfs/alkis_rp.fcgi` | dl-de/by-2-0 |
| LoD2 | Kacheln 2 × 2 km `https://geobasis-rlp.de/data/geb3dlo/current/gml/LoD2_32_{E}_{N}_2_RP.gml` (CityGML, ca. 126 MB je Kachel) | dl-de/by-2-0 |
| DGM1 | Kacheln 1 × 1 km `https://geobasis-rlp.de/data/dgm1/current/tif/dgm1_32_{E}_{N}_1_rp_{Jahr}.tif` | dl-de/by-2-0 |
| Luftbild | WMS `https://geo4.service24.rlp.de/wms/rp_dop20.fcgi` | dl-de/by-2-0 |

Quellenvermerk RLP: „©GeoBasis-DE / LVermGeoRP (Jahr), dl-de/by-2-0, http://www.lvermgeo.rlp.de [Daten bearbeitet]“

## Adresssuche und Karte

- Der Geokodierungsdienst des BKG (`sgx.geodatenzentrum.de/gdz_geokodierung`) antwortet ohne Zugangskennung mit `NOACCESS_SERVICE`. Er scheidet daher aus.
- Adresssuche über Nominatim (OpenStreetMap, ODbL, ohne Schlüssel, höchstens 1 Anfrage/s, Ergebnisse werden zwischengespeichert). Das Flurstück wird danach immer amtlich aus ALKIS bestimmt.
- Hintergrundkarte basemap.de (`sgx.geodatenzentrum.de/wms_basemapde`), wird in Etappe 3 eingebunden.

## Ergebnis der Testabrufe (Umgriff 300 × 300 m)

| | Oberpleis, Im Wiesengrund 48 | Mainz-Gonsenheim, Lennebergstraße 10 |
|---|---|---|
| Flurstück am Punkt | Gemarkung Oberpleis, Flur 1, Nr. 444, 695 m² | Gemarkung Gonsenheim, Flur 18, Nr. 127, 1.568 m² |
| Flurstücke | 158 | 139 |
| Gebäudeumringe | 165 | 215 |
| 3D-Gebäude | 160 | 209 |
| davon Dachhöhe prüfen | 23 (19 ohne Angabe, 4 Standardhöhe) | 74 (34 Photogr. manuell, 28 manuell, 9 Photogr. autom., 3 Standard) |
| Gelände | 127,73 bis 151,82 m ü. NHN | 126,22 bis 133,87 m ü. NHN |
| Rasterweite | 1,0 m | 1,0 m |
| Projektnullpunkt | E 377990, N 5618990, H 127 | E 442760, N 5539220, H 126 |
| Abrufzeit ohne Cache | ca. 15 s | ca. 17 s (LoD2-Kachel 126 MB) |
