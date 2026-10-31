#!/bin/sh
# Container entrypoint (Render, Docker Compose, VPS).
# 1. Apply database migrations (safe to repeat; serialised by a PostgreSQL advisory lock).
# 2. Create the first administrator from BOOTSTRAP_ADMIN_* only if no admin exists.
# 3. Start the ASGI server on $PORT (Render sets it; defaults to 8000).
set -eu

echo "ReviewScan: applying database migrations"
python -m alembic upgrade head

python -m app.manage bootstrap-admin

echo "ReviewScan: starting on 0.0.0.0:${PORT:-8000}"
exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-8000}" \
  --workers "${WEB_CONCURRENCY:-1}" \
  --proxy-headers \
  --forwarded-allow-ips "${FORWARDED_ALLOW_IPS:-*}" \
  --timeout-keep-alive 30 \
  --no-server-header
