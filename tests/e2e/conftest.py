"""Browser test fixtures: a real uvicorn server on a throwaway SQLite database."""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SHOTS = ROOT / "docs" / "screenshots" / "before"
playwright = pytest.importorskip("playwright.sync_api")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="session")
def server():
    port = _free_port()
    db = Path(tempfile.mkdtemp(prefix="reviewscan-e2e-")) / "e2e.db"
    base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{db.as_posix()}", "ENVIRONMENT": "test",
           "PUBLIC_BASE_URL": base, "SECRET_KEY": "e2e-secret-key-0123456789-abcdefghijklmnop",
           "SESSION_SECURE": "false", "FEEDBACK_MIN_SECONDS": "0", "FEEDBACK_RATE_LIMIT": "50",
           "LOGIN_RATE_LIMIT": "50", "NOTIFICATION_SWEEPER_ENABLED": "false", "SMTP_HOST": "", "SMTP_USERNAME": "",
           "SMTP_PASSWORD": "", "SMTP_FROM": "", "LOG_LEVEL": "WARNING", "PYTHONPATH": str(ROOT)}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT, env=env, check=True, capture_output=True)
    subprocess.run([sys.executable, str(ROOT / "tests" / "e2e" / "seed.py")], cwd=ROOT, env=env, check=True)
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
                            cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    for _ in range(100):
        try:
            urllib.request.urlopen(base + "/healthz", timeout=1)
            break
        except OSError:
            time.sleep(0.1)
    else:
        proc.kill()
        raise RuntimeError("Server did not start: " + proc.stderr.read().decode()[-2000:])
    yield {"base": base, "db": db, "env": env}
    proc.terminate()
    proc.wait(10)


@pytest.fixture(scope="session")
def browser():
    with playwright.sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


@pytest.fixture
def make_page(browser, server):
    contexts = []

    def _make(width=390, height=844, login=None, mobile=None, bypass_csp=False):
        is_mobile = width < 700 if mobile is None else mobile
        ctx = browser.new_context(viewport={"width": width, "height": height}, base_url=server["base"],
                                  device_scale_factor=2 if is_mobile else 1, is_mobile=is_mobile, has_touch=is_mobile,
                                  bypass_csp=bypass_csp)
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=server["base"])
        # Never contact Google from tests: stub every Google host.
        for pattern in ("https://g.page/**", "https://*.google.com/**", "https://maps.app.goo.gl/**"):
            ctx.route(pattern, lambda route: route.fulfill(status=200, content_type="text/html",
                                                           body="<title>Google review (stub)</title><h1>Google stub</h1>"))
        ctx.route("https://*.example/**", lambda route: route.fulfill(status=404, body=""))
        contexts.append(ctx)
        page = ctx.new_page()
        page.set_default_timeout(8000)
        if login:
            page.goto("/login")
            page.fill("#email", login[0])
            page.fill("#password", login[1])
            page.click("button[type=submit]")
            page.wait_for_url("**/admin" if "admin" in login[0] else "**/app")
        return page

    yield _make
    for ctx in contexts:
        ctx.close()


def shot(page, name: str, full_page: bool = True) -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(150)
    page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=full_page)
