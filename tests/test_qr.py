import cv2
import numpy as np
import pytest

from app.models import Business
from app.services import qr
from conftest import make_business

EXPECTED = "https://reviews.example.test/r/makeit-digital-media"


def decode_png(data: bytes) -> str:
    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    text, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
    return text


def test_png_decodes_to_public_review_url(admin):
    bid = make_business("MakeIt Digital Media", "makeit-digital-media")
    r = admin.get(f"/app/businesses/{bid}/qr.png")
    assert r.headers["content-type"] == "image/png" and r.content[:4] == b"\x89PNG"
    assert decode_png(r.content) == EXPECTED
    assert "localhost" not in decode_png(r.content)


def test_card_qr_image_decodes(admin):
    # The PDF card embeds this exact image (box_size=12).
    assert decode_png(qr.qr_png(EXPECTED, box_size=12)) == EXPECTED


def test_quiet_zone_is_present():
    image = cv2.imdecode(np.frombuffer(qr.qr_png(EXPECTED, box_size=10), dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    border = 4 * 10
    assert image[:border, :].min() == 255 and image[:, :border].min() == 255
    assert image[-border:, :].min() == 255 and image[:, -border:].min() == 255


def test_svg_and_pdf_downloads(admin):
    bid = make_business("MakeIt Digital Media", "makeit-digital-media")
    svg = admin.get(f"/app/businesses/{bid}/qr.svg?download=1")
    assert svg.headers["content-type"].startswith("image/svg+xml")
    assert b"<svg" in svg.content[:300] and b"<path" in svg.content
    assert 'attachment; filename="makeit-digital-media-qr.svg"' == svg.headers["content-disposition"]
    card = admin.get(f"/app/businesses/{bid}/card.pdf")
    assert card.content[:5] == b"%PDF-" and "review-card.pdf" in card.headers["content-disposition"]
    sheet = admin.get(f"/app/businesses/{bid}/sheet.pdf")
    assert sheet.content[:5] == b"%PDF-"


def test_card_dimensions_are_print_size():
    from reportlab.lib.units import mm
    assert round(qr.CARD_W / mm) == 54 and round(qr.CARD_H / mm) == 86
    pdf = qr.card_pdf(Business(name="A very long business name that needs wrapping onto two lines", slug="x", accent="#FFEE00"))
    assert b"/MediaBox [ 0 0 153.0709 243.7795 ]" in pdf


@pytest.mark.parametrize("accent,expected", [("#4F46E5", "white"), ("#FDE047", "ink"), ("#111827", "white"), ("#F8FAFC", "ink")])
def test_text_on_accent_is_readable(accent, expected):
    assert (qr.on_accent(accent) == qr.INK) == (expected == "ink")


def test_qr_requires_auth(client):
    bid = make_business("Cafe", "cafe")
    assert client.get(f"/app/businesses/{bid}/qr.png", follow_redirects=False).status_code == 303
