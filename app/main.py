"""ReviewScan V2 application entry point."""
from __future__ import annotations

import asyncio
import logging
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from starlette.exceptions import HTTPException as StarletteHTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware

from .auth import LoginRequired, login_redirect_url
from .config import get_settings
from .routers import admin, auth as auth_routes, owner, public
from .services.notifications import sweeper_loop
from .web import BASE, render

settings = get_settings()
logging.basicConfig(level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("reviewscan")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.public_origin_is_local and settings.environment != "test":
        log.warning("PUBLIC_BASE_URL is %s — QR codes will point to a local address.", settings.public_base_url)
    task = None
    if settings.notification_sweeper_enabled and settings.environment != "test":
        task = asyncio.create_task(sweeper_loop())
    yield
    if task:
        task.cancel()


app = FastAPI(title="ReviewScan", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)


class CachedStatic(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=604800"
        return response


app.mount("/static", CachedStatic(directory=BASE / "static"), name="static")

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    # Cross-site request guard: browsers send Origin on every POST.
    if request.method in UNSAFE_METHODS:
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") != settings.public_base_url and origin != f"{request.url.scheme}://{request.url.netloc}":
            return JSONResponse({"error": "Cross-site request blocked."}, status_code=403)
    nonce = secrets.token_urlsafe(16)
    request.state.nonce = nonce
    response = await call_next(request)
    h = response.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["Referrer-Policy"] = "strict-origin-when-cross-origin"
    h["X-Frame-Options"] = "DENY"
    h["Permissions-Policy"] = "camera=(), geolocation=(), microphone=(self), payment=()"
    h["Cross-Origin-Opener-Policy"] = "same-origin"
    h["Content-Security-Policy"] = (
        "default-src 'self'; "
        "img-src 'self' https: data:; "
        f"style-src 'self' 'nonce-{nonce}'; "
        "script-src 'self'; "
        "font-src 'self'; "
        "connect-src 'self'; "
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
    )
    if settings.session_secure:
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if request.url.path.startswith(("/admin", "/app", "/account", "/login")):
        h["Cache-Control"] = "no-store"
    return response


def _wants_json(request: Request) -> bool:
    return request.url.path.startswith("/api/") or "application/json" in request.headers.get("accept", "")


@app.exception_handler(LoginRequired)
async def login_required_handler(request: Request, exc: LoginRequired):
    if _wants_json(request):
        return JSONResponse({"error": "Sign in required."}, status_code=401)
    return RedirectResponse(login_redirect_url(exc.next_path), status_code=303)


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(request: Request, exc: StarletteHTTPException):
    detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
    if exc.status_code == 404 and detail == "Not Found":
        detail = "The page you asked for does not exist or is no longer available."
    if _wants_json(request):
        return JSONResponse({"error": detail}, status_code=exc.status_code, headers=getattr(exc, "headers", None))
    titles = {403: "You don't have access to this page", 404: "Page not found", 405: "Page not found",
              429: "Slow down a moment"}
    return render(request, "error.html", status_code=exc.status_code, code=exc.status_code,
                  title=titles.get(exc.status_code, "Something went wrong"), message=detail)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    fields = []
    for err in exc.errors():
        loc = [str(p) for p in err.get("loc", []) if p not in ("body", "query", "path")]
        if loc:
            fields.append(loc[-1])
    message = "Check the highlighted fields and try again."
    if _wants_json(request):
        return JSONResponse({"error": message, "fields": sorted(set(fields))}, status_code=422)
    return render(request, "error.html", status_code=422, code=422, title="Some details are missing", message=message)


@app.exception_handler(Exception)
async def unhandled_handler(request: Request, exc: Exception):
    log.exception("Unhandled error on %s %s", request.method, request.url.path)
    if _wants_json(request):
        return JSONResponse({"error": "Something went wrong on our side. Please try again."}, status_code=500)
    return render(request, "error.html", status_code=500, code=500, title="Something went wrong",
                  message="The server hit an unexpected problem. Please try again in a moment.")


app.include_router(public.router)
app.include_router(auth_routes.router)
app.include_router(admin.router)
app.include_router(owner.router)
