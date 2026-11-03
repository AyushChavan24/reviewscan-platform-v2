"""Test harness for the Cloudflare Worker.

Starts the real Worker in the local Cloudflare runtime (`wrangler dev`, workerd + local D1)
on a free port, with its own throwaway D1 directory, after applying the D1 migrations.
A fake SMTP server records email. Tests talk to the Worker only over HTTP and inspect
the local D1 SQLite file read-only.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import httpx
import pytest

WORKER = Path(__file__).resolve().parents[1]
SECRET = "test-secret-key-0123456789-abcdefghijklmnopqrstuvwxyz"
SETUP_TOKEN = "test-setup-token-0123456789"
ADMIN_EMAIL = "admin@reviewscan.dev"
PASSWORD = "Correct-Horse-Battery-9"
NPX = shutil.which("npx") or shutil.which("npx.cmd")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Mailbox:
    def __init__(self, path: Path):
        self.path = path
        self.control = path.with_suffix(".control.json")

    def set_mode(self, mode: str) -> None:
        self.control.write_text(json.dumps({"mode": mode}))

    def messages(self) -> list[dict]:
        if not self.path.exists():
            return []
        return [json.loads(line) for line in self.path.read_text(encoding="utf-8").splitlines() if line.strip()]


class Server:
    def __init__(self, base: str, persist: Path, mailbox: Mailbox):
        self.base = base
        self.persist = persist
        self.mailbox = mailbox

    def db(self) -> sqlite3.Connection:
        files = [p for p in self.persist.rglob("*.sqlite") if "D1" in str(p) or "d1" in str(p)]
        assert files, "local D1 database file not found"
        con = sqlite3.connect(f"file:{max(files, key=lambda p: p.stat().st_size)}?mode=ro", uri=True, timeout=5)
        con.row_factory = sqlite3.Row
        return con

    def query(self, sql: str, *args):
        with self.db() as con:
            return [dict(r) for r in con.execute(sql, args).fetchall()]

    def wait_for(self, sql: str, *args, predicate=lambda rows: bool(rows), timeout=8.0):
        end = time.time() + timeout
        rows = []
        while time.time() < end:
            rows = self.query(sql, *args)
            if predicate(rows):
                return rows
            time.sleep(0.15)
        return rows


def _launch(seed_sql: Path | None = None):
    if not NPX:
        pytest.skip("npx (Node.js) is required to run the Worker locally")
    tmp = Path(tempfile.mkdtemp(prefix="reviewscan-cf-"))
    persist = tmp / "state"
    smtp_port, port, inspector = free_port(), free_port(), free_port()
    mailbox = Mailbox(tmp / "mail.jsonl")
    mailbox.set_mode("ok")
    smtp = subprocess.Popen([sys.executable, str(WORKER / "tests" / "fake_smtp.py"), str(smtp_port), str(mailbox.path)],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert smtp.stdout.readline().strip() == "ready"
    env_file = tmp / "test.env"
    env_file.write_text("\n".join([
        "ENVIRONMENT=development", f"SECRET_KEY={SECRET}", f"SETUP_TOKEN={SETUP_TOKEN}",
        f"PUBLIC_BASE_URL=http://127.0.0.1:{port}", "EMAIL_PROVIDER=smtp", "SMTP_HOST=127.0.0.1",
        f"SMTP_PORT={smtp_port}", "SMTP_SECURITY=off", "SMTP_USERNAME=sender@example.com",
        "SMTP_PASSWORD=fake-app-password-for-tests", "SMTP_FROM=sender@example.com",
        "FEEDBACK_MIN_SECONDS=0", f"FEEDBACK_RATE_LIMIT={50 if seed_sql else 5}", f"LOGIN_RATE_LIMIT={50 if seed_sql else 5}",
        "NOTIFICATION_INLINE_ATTEMPTS=2",
        "AI_PROVIDER=mock", "AI_GLOBAL_DAILY_LIMIT=1000", "AI_IP_HOURLY_LIMIT=50",
    ]) + "\n")
    run = lambda *a: subprocess.run([NPX, "wrangler", *a], cwd=WORKER, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
    migrated = run("d1", "migrations", "apply", "DB", "--local", "--persist-to", str(persist))
    assert migrated.returncode == 0, migrated.stdout + migrated.stderr
    if seed_sql:
        seeded = run("d1", "execute", "DB", "--local", "--persist-to", str(persist), f"--file={seed_sql}")
        assert seeded.returncode == 0, seeded.stdout + seeded.stderr
    log = (tmp / "wrangler.log").open("w", encoding="utf-8", errors="replace")
    proc = subprocess.Popen([NPX, "wrangler", "dev", "--ip", "127.0.0.1", "--port", str(port), "--inspector-port", str(inspector),
                             "--persist-to", str(persist), "--env-file", str(env_file), "--show-interactive-dev-session=false"],
                            cwd=WORKER, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, "NO_COLOR": "1"})
    base = f"http://127.0.0.1:{port}"
    for _ in range(180):
        try:
            urllib.request.urlopen(base + "/healthz", timeout=1)
            break
        except OSError:
            time.sleep(0.5)
    else:
        proc.kill()
        raise RuntimeError("wrangler dev did not start:\n" + (tmp / "wrangler.log").read_text(errors="replace")[-3000:])
    srv = Server(base, persist, mailbox)
    srv.log_path = tmp / "wrangler.log"
    with httpx.Client(base_url=base, timeout=30) as c:
        r = c.post("/setup", data={"token": SETUP_TOKEN, "name": "Ayush Chavan", "email": ADMIN_EMAIL, "password": PASSWORD, "confirm": PASSWORD})
        assert r.status_code == 303, r.text[:500]
    return srv, proc, smtp


def _stop(proc, smtp):
    proc.terminate()
    smtp.terminate()
    try:
        proc.wait(10)
    except subprocess.TimeoutExpired:
        proc.kill()


@pytest.fixture(scope="session")
def server():
    srv, proc, smtp = _launch()
    yield srv
    _stop(proc, smtp)


@pytest.fixture(scope="session")
def demo_server():
    """A separate Worker seeded with clearly-labelled demo data (scripts/demo-seed.sql) for visual tests."""
    srv, proc, smtp = _launch(WORKER / "scripts" / "demo-seed.sql")
    yield srv
    _stop(proc, smtp)


_ip = [0]


def new_client(server: Server, ip: str | None = None) -> httpx.Client:
    _ip[0] += 1
    return httpx.Client(base_url=server.base, timeout=30, follow_redirects=False,
                        headers={"CF-Connecting-IP": ip or f"198.51.100.{_ip[0] % 250}"})


def csrf_from(html: str) -> str:
    m = re.search(r'name="csrf_token" value="([^"]+)"', html)
    assert m, "CSRF token missing"
    return m.group(1)


def login(c: httpx.Client, email: str, password: str = PASSWORD, next_path: str = "") -> httpx.Response:
    page = c.get("/login")
    pre = re.search(r'name="prelogin" value="([^"]+)"', page.text).group(1)
    return c.post("/login", data={"email": email, "password": password, "prelogin": pre, "next": next_path})


@pytest.fixture
def admin(server) -> httpx.Client:
    c = new_client(server)
    assert login(c, ADMIN_EMAIL).status_code == 303
    return c


_n = [0]


def unique(prefix: str) -> str:
    _n[0] += 1
    return f"{prefix}-{int(time.time() * 1000) % 10_000_000}-{_n[0]}"


def create_business(admin: httpx.Client, name: str | None = None, **fields) -> dict:
    slug = fields.pop("slug", None) or unique("biz")
    token = csrf_from(admin.get("/admin/businesses/new").text)
    data = {"csrf_token": token, "name": name or f"Test {slug}", "slug": slug, "industry": "general",
            "google_review_url": "https://g.page/r/TESTONLY/review", "owner_email": f"owner-{slug}@example.com",
            "accent": "#5036F5", "active": "on", **fields}
    r = admin.post("/admin/businesses/new", data=data)
    assert r.status_code == 303, r.text[:1500]
    bid = int(re.search(r"/admin/businesses/(\d+)", r.headers["location"]).group(1))
    return {"id": bid, "slug": slug, "name": data["name"]}


def grant_owner(admin: httpx.Client, business_id: int, email: str, password: str = PASSWORD) -> None:
    token = csrf_from(admin.get(f"/admin/businesses/{business_id}").text)
    r = admin.post(f"/admin/businesses/{business_id}/owners", data={"csrf_token": token, "email": email, "password": password})
    assert r.status_code == 303, r.text[:1500]


def form_token(slug: str, age_seconds: float = 30) -> str:
    """Sign a feedback form token exactly like the Worker does (secret is the test secret)."""
    ts = int(time.time() - age_seconds)
    mac = hmac.new(SECRET.encode(), f"feedback:{slug}|{ts}".encode(), hashlib.sha256).digest()
    return f"{ts}.{base64.urlsafe_b64encode(mac).decode().rstrip('=')[:24]}"


def submit(c: httpx.Client, slug: str, **body) -> httpx.Response:
    payload = {"rating": 2, "message": "The table was not ready when we arrived.", "token": form_token(slug), **body}
    return c.post(f"/api/r/{slug}/feedback", json=payload)


# ---------------------------------------------------------------- browser (Playwright)

@pytest.fixture(scope="session")
def browser():
    sync_api = pytest.importorskip("playwright.sync_api")
    with sync_api.sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


@pytest.fixture
def browser_page(browser):
    ctx = browser.new_context(viewport={"width": 900, "height": 900})
    page = ctx.new_page()
    yield page
    ctx.close()
