"""Shared template configuration."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode

from fastapi import Request
from fastapi.templating import Jinja2Templates
from markupsafe import Markup, escape

from . import __version__
from .config import get_settings
from .security import hex_ok
from .services.suggestions import INDUSTRIES

BASE = Path(__file__).resolve().parent
templates = Jinja2Templates(directory=BASE / "templates")

NOTICES = {
    "created": "Business created. Review its details, then download the QR card.",
    "saved": "Changes saved.",
    "activated": "Business activated. Its review page is live.",
    "deactivated": "Business deactivated. Its review page now shows as unavailable.",
    "suggestions": "Review suggestions saved.",
    "suggestions_reset": "Suggestions reset to the industry defaults.",
    "owner_added": "Owner access granted.",
    "owner_removed": "Owner access removed.",
    "retried": "Notification retry finished. Check the status below.",
    "retry_busy": "A notification for this feedback is already being sent.",
    "deleted": "Deleted.",
    "password": "Password updated.",
    "marked": "Marked as read.",
}


def icon(name: str, size: int = 18, cls: str = "") -> Markup:
    return Markup(
        f'<svg class="icon {escape(cls)}" width="{size}" height="{size}" aria-hidden="true" focusable="false">'
        f'<use href="/static/icons.svg?v={__version__}#{escape(name)}"></use></svg>'
    )


def fmt_dt(value: datetime | None, fmt: str = "%d %b %Y, %H:%M") -> str:
    if not value:
        return "—"
    return value.replace(tzinfo=timezone.utc).strftime(fmt)


def time_ago(value: datetime | None) -> str:
    if not value:
        return "—"
    delta = datetime.now(timezone.utc).replace(tzinfo=None) - value
    s = int(delta.total_seconds())
    if s < 60:
        return "just now"
    if s < 3600:
        return f"{s // 60} min ago"
    if s < 86400:
        return f"{s // 3600} h ago"
    if s < 86400 * 7:
        d = s // 86400
        return f"{d} day{'s' if d != 1 else ''} ago"
    return fmt_dt(value, "%d %b %Y")


def query_with(request: Request, **changes) -> str:
    params = dict(request.query_params)
    params.pop("notice", None)
    for k, v in changes.items():
        if v in (None, ""):
            params.pop(k, None)
        else:
            params[k] = v
    return "?" + urlencode(params) if params else request.url.path


templates.env.globals.update(
    icon=icon,
    INDUSTRIES=INDUSTRIES,
    app_version=__version__,
    settings=get_settings(),
    query_with=query_with,
)
def safe_hex(value: str | None) -> str:
    return value if value and hex_ok(value) else "#4F46E5"


templates.env.filters.update(dt=fmt_dt, ago=time_ago, hex=safe_hex)


def render(request: Request, name: str, status_code: int = 200, **ctx):
    ctx.setdefault("auth", getattr(request.state, "auth", None))
    ctx.setdefault("notice", NOTICES.get(request.query_params.get("notice", "")))
    ctx.setdefault("nonce", getattr(request.state, "nonce", ""))
    return templates.TemplateResponse(request, name, ctx, status_code=status_code)
