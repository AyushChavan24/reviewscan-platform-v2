"""Password hashing, tokens and input validators."""
from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import time
import unicodedata
from urllib.parse import urlparse

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from .config import get_settings

_hasher = PasswordHasher(time_cost=3, memory_cost=19456, parallelism=1)
MIN_PASSWORD_LENGTH = 12

# A pre-computed hash so failed logins for unknown emails cost the same time.
_DUMMY_HASH = _hasher.hash("timing-equaliser-not-a-password")


def validate_password(password: str, email: str = "") -> None:
    if len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")
    if len(password) > 256:
        raise ValueError("Password must be 256 characters or fewer.")
    if len(set(password)) < 5:
        raise ValueError("Password is too repetitive. Use a longer, varied passphrase.")
    if email and email.split("@")[0].lower() in password.lower() and len(email.split("@")[0]) >= 4:
        raise ValueError("Password must not contain your email name.")


def hash_password(password: str, email: str = "") -> str:
    validate_password(password, email)
    return _hasher.hash(password)


def verify_password(stored: str | None, attempted: str) -> bool:
    try:
        return _hasher.verify(stored or _DUMMY_HASH, attempted) and stored is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError, ValueError):
        return False


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def keyed_hash(value: str) -> str:
    """One-way, secret-keyed hash for IPs/emails used only for throttling."""
    key = get_settings().secret_key.encode()
    return hmac.new(key, value.encode(), hashlib.sha256).hexdigest()


# ---- signed, time-stamped form tokens (spam protection for public forms) ----

def sign_form_token(scope: str, now: float | None = None) -> str:
    ts = str(int(now if now is not None else time.time()))
    mac = hmac.new(get_settings().secret_key.encode(), f"{scope}|{ts}".encode(), hashlib.sha256).digest()
    return ts + "." + base64.urlsafe_b64encode(mac[:18]).decode()


def form_token_age(scope: str, token: str, now: float | None = None) -> float | None:
    """Return the token age in seconds, or None if it is invalid."""
    try:
        ts, mac = token.split(".", 1)
        expected = sign_form_token(scope, float(ts)).split(".", 1)[1]
    except (ValueError, AttributeError):
        return None
    if not hmac.compare_digest(expected, mac):
        return None
    return (now if now is not None else time.time()) - int(ts)


# ---- validators ----

SLUG_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
HEX_RE = re.compile(r"#[0-9a-fA-F]{6}")
GOOGLE_HOSTS = ("maps.app.goo.gl", "goo.gl", "g.page", "g.co")


def slugify(value: str) -> str:
    value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    value = re.sub(r"[^a-zA-Z0-9]+", "-", value).strip("-").lower()
    return re.sub(r"-{2,}", "-", value)[:80].strip("-")


def slug_ok(value: str) -> bool:
    return bool(SLUG_RE.fullmatch(value)) and 2 <= len(value) <= 80


def hex_ok(value: str) -> bool:
    return bool(HEX_RE.fullmatch(value))


def https_url_ok(value: str) -> bool:
    if not value:
        return True
    if len(value) > 500 or any(c.isspace() for c in value):
        return False
    try:
        u = urlparse(value)
    except ValueError:
        return False
    return u.scheme == "https" and bool(u.hostname) and "." in (u.hostname or "") and not (u.username or u.password)


def google_review_url_ok(value: str) -> bool:
    """Only official Google destinations; blocks open-redirect style abuse."""
    if not value or len(value) > 900 or any(c.isspace() for c in value):
        return False
    try:
        u = urlparse(value)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    if u.scheme != "https" or u.username or u.password or u.port not in (None, 443):
        return False
    return host == "google.com" or host.endswith(".google.com") or host in GOOGLE_HOSTS


def safe_next_path(value: str | None, default: str = "/dashboard") -> str:
    """Allow only same-site relative paths for post-login redirects."""
    if not value or not value.startswith("/") or value.startswith("//") or "\\" in value:
        return default
    if any(ord(c) < 32 for c in value):
        return default
    return value
