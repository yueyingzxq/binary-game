from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def normalize_base_path(raw: str | None) -> str:
    """Normalize BASE_PATH to either '' (root) or '/segment[/segment]' (no trailing slash)."""
    if not raw:
        return ""
    value = raw.strip()
    if not value or value == "/":
        return ""
    if not value.startswith("/"):
        value = "/" + value
    value = value.rstrip("/")
    # Collapse duplicate slashes
    while "//" in value:
        value = value.replace("//", "/")
    return "" if value == "/" else value


def _load_dotenv_if_present() -> None:
    """Lightweight .env loader so direct `uvicorn backend.main:app` works locally."""
    env_file = PROJECT_ROOT / ".env"
    if not env_file.is_file():
        return
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        return


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    db_path: Path
    uploads_dir: Path
    frontend_dist_dir: Path
    base_path: str
    admin_username: str
    admin_password: str
    secret_key: str
    session_ttl_hours: int
    max_upload_mb: int
    cookie_secure: str
    log_level: str

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024


def get_settings() -> Settings:
    _load_dotenv_if_present()
    data_dir = Path(os.environ.get("DATA_DIR", str(PROJECT_ROOT / "data"))).resolve()
    frontend_dist = Path(
        os.environ.get("FRONTEND_DIST_DIR", str(PROJECT_ROOT / "frontend" / "dist"))
    ).resolve()
    try:
        session_ttl = max(1, int(os.environ.get("SESSION_TTL_HOURS", "168")))
    except ValueError:
        session_ttl = 168
    try:
        max_upload = max(1, min(100, int(os.environ.get("MAX_UPLOAD_MB", "10"))))
    except ValueError:
        max_upload = 10

    secret = os.environ.get("SECRET_KEY", "").strip()
    if not secret:
        secret = "nowcraft-dev-insecure-secret-change-in-production"

    return Settings(
        data_dir=data_dir,
        db_path=data_dir / "nowcraft.db",
        uploads_dir=data_dir / "uploads",
        frontend_dist_dir=frontend_dist,
        base_path=normalize_base_path(os.environ.get("BASE_PATH", "")),
        admin_username=os.environ.get("ADMIN_USERNAME", "admin").strip() or "admin",
        admin_password=os.environ.get("ADMIN_PASSWORD", "nowcraft123").strip() or "nowcraft123",
        secret_key=secret,
        session_ttl_hours=session_ttl,
        max_upload_mb=max_upload,
        cookie_secure=os.environ.get("COOKIE_SECURE", "auto").strip().lower() or "auto",
        log_level=os.environ.get("LOG_LEVEL", "info").strip().lower() or "info",
    )
