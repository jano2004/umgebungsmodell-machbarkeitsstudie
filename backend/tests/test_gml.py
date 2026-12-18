from app.adapters.common import km_tiles, parse_parcel
from lxml import etree

FL = b"""<Flurstueck xmlns="http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht/2.0"
 xmlns:gml="http://www.opengis.net/gml/3.2" gml:id="X"><flstkennz>0540610010059000__</flstkennz>
<gemarkung>Musterstadt</gemarkung><flur>Flur 1</flur><flstnrzae>590</flstnrzae><flstnrnen>12</flstnrnen>
<flaeche>100.0</flaeche><lagebeztxt>Teststr.</lagebeztxt><geometrie><gml:Polygon><gml:exterior><gml:LinearRing>
<gml:posList>0 0 10 0 10 10 0 10 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></geometrie></Flurstueck>"""


def test_parse_parcel():
    p = parse_parcel(etree.fromstring(FL))
    assert (p.gemarkung, p.flur, p.nummer) == ("Musterstadt", "1", "590/12")
    assert p.geometry.area == 100


def test_km_tiles():
    assert km_tiles((377838, 5618841, 378138, 5619141)) == [(377, 5618), (377, 5619), (378, 5618), (378, 5619)]
    assert km_tiles((442610, 5539070, 442910, 5539370), 2) == [(442, 5538)]
