"""PDF der Auswertung (Variantenvergleich) mit matplotlib, ohne weitere Abhängigkeiten."""
from __future__ import annotations

import base64
import io
import textwrap

import matplotlib

matplotlib.use("Agg")
import matplotlib.image as mpimg  # noqa: E402
from matplotlib.backends.backend_pdf import PdfPages  # noqa: E402
from matplotlib.figure import Figure  # noqa: E402

A4Q = (11.69, 8.27)
RED = "#d0021b"
FONT = {"family": "DejaVu Sans"}


def _img(data_url: str | None):
    if not data_url or "," not in data_url:
        return None
    raw = base64.b64decode(data_url.split(",", 1)[1])
    return mpimg.imread(io.BytesIO(raw), format="png")


def _header(fig: Figure, titel: str, untertitel: str, seite: int, hinweis: str):
    fig.text(0.04, 0.955, titel, fontsize=14, weight="bold", **FONT)
    fig.text(0.04, 0.925, untertitel, fontsize=8.5, color="#444", **FONT)
    fig.add_artist(matplotlib.lines.Line2D([0.04, 0.96], [0.912, 0.912], color="black", lw=0.8))
    fig.text(0.04, 0.025, hinweis, fontsize=7.5, weight="bold", **FONT)
    fig.text(0.96, 0.025, f"Seite {seite}", fontsize=7.5, ha="right", **FONT)


def build_pdf(d: dict) -> bytes:
    titel = d.get("titel", "Auswertung")
    unter = d.get("untertitel", "")
    hinweis = d.get("hinweis", "Vorprüfung, ersetzt keinen bauordnungsrechtlichen Nachweis.")
    spalten: list[str] = d.get("spalten", [])
    zeilen: list[list[str]] = d.get("zeilen", [])
    varianten: list[dict] = d.get("varianten", [])
    vermerke: list[str] = d.get("vermerke", [])
    buf = io.BytesIO()
    seite = 1
    with PdfPages(buf, metadata={"Title": titel, "Creator": "umgebungsmodell-machbarkeitsstudie"}) as pdf:
        # Seite 1: Vergleichstabelle
        fig = Figure(figsize=A4Q)
        _header(fig, titel, unter, seite, hinweis)
        ax = fig.add_axes([0.04, 0.2, 0.92, 0.68]); ax.axis("off")
        if spalten and zeilen:
            tab = ax.table(cellText=zeilen, colLabels=spalten, loc="upper left", cellLoc="right", colLoc="right")
            tab.auto_set_font_size(False); tab.set_fontsize(8.5); tab.scale(1, 1.45)
            for (r, c), cell in tab.get_celld().items():
                cell.set_edgecolor("#bbbbbb"); cell.set_linewidth(0.4)
                if c == 0:
                    cell._loc = "left"; cell.get_text().set_ha("left")
                if r == 0:
                    cell.set_text_props(weight="bold"); cell.set_edgecolor("black")
                elif zeilen[r - 1][0].startswith("Verstöße") and cell.get_text().get_text() not in ("0", "Verstöße"):
                    cell.get_text().set_color(RED)
        y = 0.18
        for v in vermerke[:6]:
            fig.text(0.04, y, textwrap.shorten(v, 190), fontsize=6.5, color="#555", **FONT); y -= 0.018
        pdf.savefig(fig); seite += 1
        # je Variante: Schnitt, 3D-Bild, Verstöße
        for v in varianten:
            fig = Figure(figsize=A4Q)
            _header(fig, f"{titel} · Variante {v.get('name', '')}", unter, seite, hinweis)
            for i, key in enumerate(("bild", "schnitt")):
                im = _img(v.get(key))
                ax = fig.add_axes([0.04 + i * 0.47, 0.32, 0.45, 0.56]); ax.axis("off")
                ax.set_title("3D" if key == "bild" else v.get("schnitt_titel", "Schnitt"), fontsize=9, loc="left", **FONT)
                if im is not None:
                    ax.imshow(im); ax.set_aspect("equal")
                else:
                    ax.text(0.5, 0.5, "nicht verfügbar", ha="center", color="#777", fontsize=9, transform=ax.transAxes)
            y = 0.27
            vs = v.get("verstoesse", [])
            gs = v.get("geschosse", [])
            fig.text(0.04, y, "Kein Verstoß" if not vs else (f"{len(vs)} Verstoß:" if len(vs) == 1 else f"{len(vs)} Verstöße:"), fontsize=10, weight="bold",
                     color="black" if not vs else RED, **FONT)
            y -= 0.03
            for t in vs[:9]:
                fig.text(0.05, y, "– " + textwrap.shorten(t, 90 if gs else 170), fontsize=8, color=RED, **FONT); y -= 0.022
            if gs:
                gy = 0.27
                fig.text(0.52, gy, "Geschosse", fontsize=10, weight="bold", **FONT)
                gy -= 0.03
                for t in gs[:10]:
                    fig.text(0.53, gy, textwrap.shorten(t, 105), fontsize=7.5, **FONT); gy -= 0.02
            ng = v.get("nicht_geprueft", 0)
            if ng:
                fig.text(0.04, max(y - 0.01, 0.06), f"{ng} Punkte nicht geprüft (siehe App, Reiter Baurecht).", fontsize=8, color="#b36200", **FONT)
            pdf.savefig(fig); seite += 1
            # Straßenansicht mit Nachbarbebauung auf eigener Seite
            im = _img(v.get("ansicht"))
            if im is not None:
                fig = Figure(figsize=A4Q)
                _header(fig, f"{titel} · Variante {v.get('name', '')}", unter, seite, hinweis)
                ax = fig.add_axes([0.04, 0.08, 0.92, 0.8]); ax.axis("off")
                ax.set_title(v.get("ansicht_titel", "Ansicht"), fontsize=9, loc="left", **FONT)
                ax.imshow(im); ax.set_aspect("equal")
                pdf.savefig(fig); seite += 1
    return buf.getvalue()
