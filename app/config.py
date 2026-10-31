"""Environment-based configuration.

Every secret comes from the environment (or a local, git-ignored `.env`).
In production the settings are validated at start-up so an unsafe
deployment fails loudly instead of running with development defaults.
"""
from __future__ import annotations

from functools import lru_cache
from urllib.parse import urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_SECRET = "development-only-secret-change-me-0000000000"


def normalize_database_url(url: str) -> str:
    """Render and most hosts hand out `postgres://` URLs; SQLAlchemy needs a driver name."""
    url = url.strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = Field(default="development", description="development | test | production")
    database_url: str = "sqlite:///./reviewscan_dev.db"
    public_base_url: str = ""
    # Render sets this automatically for every web service.
    render_external_url: str = ""

    secret_key: str = DEV_SECRET
    session_secure: bool | None = None
    session_hours: int = 12

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_from_name: str = "ReviewScan"
    smtp_timeout_seconds: int = 15

    # Delivery retries for transient SMTP failures.
    notification_inline_attempts: int = 3
    notification_max_attempts: int = 6
    notification_retry_interval_seconds: int = 300
    notification_sweeper_enabled: bool = True

    feedback_rate_limit: int = 8
    feedback_window_minutes: int = 60
    feedback_min_seconds: int = 3
    login_rate_limit: int = 10
    login_window_minutes: int = 15

    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = ""

    log_level: str = "INFO"

    @model_validator(mode="after")
    def _derive(self) -> "Settings":
        self.database_url = normalize_database_url(self.database_url)
        base = (self.public_base_url or self.render_external_url or "http://127.0.0.1:8000").strip()
        self.public_base_url = base.rstrip("/")
        if self.session_secure is None:
            self.session_secure = self.public_base_url.startswith("https://")
        if self.is_production:
            problems = self.production_problems()
            if problems:
                raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def public_origin_is_local(self) -> bool:
        host = (urlparse(self.public_base_url).hostname or "").lower()
        return host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith(".local")

    @property
    def smtp_configured(self) -> bool:
        return all((self.smtp_host, self.smtp_username, self.smtp_password, self.smtp_from))

    def production_problems(self) -> list[str]:
        problems = []
        if self.secret_key == DEV_SECRET or len(self.secret_key) < 32:
            problems.append("SECRET_KEY must be a random value of at least 32 characters")
        if not self.public_base_url.startswith("https://") or self.public_origin_is_local:
            problems.append("PUBLIC_BASE_URL must be the public https:// origin")
        if self.is_sqlite:
            problems.append("DATABASE_URL must point to PostgreSQL in production")
        if not self.session_secure:
            problems.append("SESSION_SECURE must be true in production")
        return problems


@lru_cache
def get_settings() -> Settings:
    return Settings()
