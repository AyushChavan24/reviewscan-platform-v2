"""QR codes and the printable review card."""
from __future__ import annotations

import io
from urllib.parse import urlparse

import qrcode
import qrcode.image.svg
from qrcode.constants import ERROR_CORRECT_Q
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

from ..config import get_settings
from ..models import Business

QUIET_ZONE = 4  # modules, as required by ISO/IEC 18004
CARD_W, CARD_H = 54 * mm, 86 * mm
INK = HexColor("#111827")
MUTED = HexColor("#64748B")
LINE = HexColor("#E2E8F0")


def review_url(business: Business) -> str:
    return f"{get_settings().public_base_url}/r/{business.slug}"


def _qr(url: str) -> qrcode.QRCode:
    q = qrcode.QRCode(error_correction=ERROR_CORRECT_Q, box_size=16, border=QUIET_ZONE)
    q.add_data(url)
    q.make(fit=True)
    return q


def qr_png(url: str, box_size: int = 16) -> bytes:
    q = _qr(url)
    q.box_size = box_size
    img = q.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def qr_svg(url: str) -> bytes:
    img = qrcode.make(url, image_factory=qrcode.image.svg.SvgPathFillImage,
                      error_correction=ERROR_CORRECT_Q, box_size=10, border=QUIET_ZONE)
    buf = io.BytesIO()
    img.save(buf)
    return buf.getvalue()


def _luminance(hex_color: str) -> float:
    r, g, b = (int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in (r, g, b)]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def on_accent(hex_color: str):
    """White or ink text, whichever contrasts better with the accent."""
    lum = _luminance(hex_color)
    return white if (1.05 / (lum + 0.05)) >= ((lum + 0.05) / 0.05) else INK


def _fit_lines(text: str, font: str, size: float, max_w: float, max_lines: int = 2) -> tuple[list[str], float]:
    """Wrap text into at most `max_lines`, shrinking the font if needed."""
    while size >= 6:
        words, lines, cur = text.split(), [], ""
        for w in words:
            trial = f"{cur} {w}".strip()
            if stringWidth(trial, font, size) <= max_w:
                cur = trial
            else:
                if cur:
                    lines.append(cur)
                cur = w
        lines.append(cur)
        if len(lines) <= max_lines and all(stringWidth(line, font, size) <= max_w for line in lines):
            return lines, size
        size -= 0.5
    clipped = text
    while stringWidth(clipped + "…", font, size) > max_w and len(clipped) > 1:
        clipped = clipped[:-1]
    return [clipped + "…"], size


def draw_card(c: Canvas, x: float, y: float, business: Business, url: str) -> None:
    accent = HexColor(business.accent)
    fg = on_accent(business.accent)
    c.saveState()
    c.translate(x, y)
    c.setFillColor(white)
    c.rect(0, 0, CARD_W, CARD_H, stroke=0, fill=1)

    # Brand band — mirrors the header of the customer page.
    band_h = 19 * mm
    c.setFillColor(accent)
    c.rect(0, CARD_H - band_h, CARD_W, band_h, stroke=0, fill=1)
    mono_r = 4.6 * mm
    mono_cx, mono_cy = 4.5 * mm + mono_r, CARD_H - band_h / 2
    c.setFillColor(white if fg == INK else white)
    c.circle(mono_cx, mono_cy, mono_r, stroke=0, fill=1)
    c.setFillColor(accent if _luminance(business.accent) < 0.6 else INK)
    c.setFont("Helvetica-Bold", 12)
    initial = (business.name.strip()[:1] or "R").upper()
    c.drawCentredString(mono_cx, mono_cy - 4.2, initial)

    text_x = mono_cx + mono_r + 3 * mm
    lines, size = _fit_lines(business.name, "Helvetica-Bold", 10, CARD_W - text_x - 4 * mm)
    c.setFillColor(fg)
    c.setFont("Helvetica-Bold", size)
    total = len(lines) * size * 1.15
    ty = mono_cy + total / 2 - size * 0.85
    for line in lines:
        c.drawString(text_x, ty, line)
        ty -= size * 1.15

    # Headline
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 13)
    c.drawCentredString(CARD_W / 2, CARD_H - band_h - 8 * mm, "Scan to review")
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 7)
    c.drawCentredString(CARD_W / 2, CARD_H - band_h - 12 * mm, "Tell us how your visit went")

    # QR (the PNG already contains a 4-module white quiet zone).
    qr_size = 37 * mm
    qx, qy = (CARD_W - qr_size) / 2, CARD_H - band_h - 14.5 * mm - qr_size
    c.setStrokeColor(LINE)
    c.setLineWidth(0.6)
    c.roundRect(qx - 1 * mm, qy - 1 * mm, qr_size + 2 * mm, qr_size + 2 * mm, 2.2 * mm, stroke=1, fill=0)
    c.drawImage(ImageReader(io.BytesIO(qr_png(url, box_size=12))), qx, qy, qr_size, qr_size)

    # Steps — a genuine sequence, so it is numbered.
    c.setFont("Helvetica", 5.6)
    c.setFillColor(INK)
    steps = ("1  Open camera", "2  Scan the code", "3  Share your experience")
    widths = [stringWidth(s, "Helvetica", 5.6) for s in steps]
    gap = 2.2 * mm
    sx = (CARD_W - sum(widths) - gap * 2) / 2
    for s, w in zip(steps, widths):
        c.drawString(sx, qy - 5.2 * mm, s)
        sx += w + gap

    # Footer URL (host + path, no scheme).
    parsed = urlparse(url)
    short = f"{parsed.netloc}{parsed.path}"
    c.setFillColor(MUTED)
    font_size = 5.2
    while stringWidth(short, "Helvetica", font_size) > CARD_W - 8 * mm and font_size > 3.8:
        font_size -= 0.2
    c.setFont("Helvetica", font_size)
    c.drawCentredString(CARD_W / 2, 4.2 * mm, short)
    c.restoreState()


def card_pdf(business: Business) -> bytes:
    url = review_url(business)
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=(CARD_W, CARD_H))
    c.setTitle(f"{business.name} review card")
    c.setAuthor("ReviewScan")
    draw_card(c, 0, 0, business, url)
    c.showPage()
    c.save()
    return buf.getvalue()


def sheet_pdf(business: Business) -> bytes:
    """A4 sheet of 9 cards with crop marks, for home or office printing."""
    url = review_url(business)
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=A4)
    c.setTitle(f"{business.name} review cards (A4)")
    page_w, page_h = A4
    gap = 8 * mm
    cols, rows = 3, 3
    grid_w, grid_h = cols * CARD_W + (cols - 1) * gap, rows * CARD_H + (rows - 1) * gap
    ox, oy = (page_w - grid_w) / 2, (page_h - grid_h) / 2
    c.setStrokeColor(HexColor("#94A3B8"))
    c.setLineWidth(0.3)
    for r in range(rows):
        for col in range(cols):
            x, y = ox + col * (CARD_W + gap), oy + r * (CARD_H + gap)
            draw_card(c, x, y, business, url)
            m = 2.5 * mm
            for cx, cy in ((x, y), (x + CARD_W, y), (x, y + CARD_H), (x + CARD_W, y + CARD_H)):
                dx = -1 if cx == x else 1
                dy = -1 if cy == y else 1
                c.line(cx + dx * 0.8 * mm, cy, cx + dx * (0.8 * mm + m), cy)
                c.line(cx, cy + dy * 0.8 * mm, cx, cy + dy * (0.8 * mm + m))
    c.setFont("Helvetica", 7)
    c.setFillColor(MUTED)
    c.drawCentredString(page_w / 2, 8 * mm, "Print at 100% (actual size). Cut along the crop marks. Each card is 54 × 86 mm.")
    c.showPage()
    c.save()
    return buf.getvalue()
