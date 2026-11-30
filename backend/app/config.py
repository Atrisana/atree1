"""AF Intelligence FastAPI Configuration."""
import os
from dataclasses import dataclass, field


@dataclass
class Settings:
    app_name: str = "AF Intelligence"
    api_prefix: str = "/api/v1"
    database_url: str = field(default_factory=lambda: os.environ.get("DATABASE_URL", ""))
    supabase_url: str = field(default_factory=lambda: os.environ.get("SUPABASE_URL", ""))
    supabase_service_role_key: str = field(default_factory=lambda: os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))
    master_access_key: str = field(default_factory=lambda: os.environ.get("AF_MASTER_ACCESS_KEY", ""))
    upstox_access_token: str = field(default_factory=lambda: os.environ.get("UPSTOX_ACCESS_TOKEN", ""))
    openrouter_api_key_1: str = field(default_factory=lambda: os.environ.get("OPENROUTER_API_KEY_1", ""))
    openrouter_api_key_2: str = field(default_factory=lambda: os.environ.get("OPENROUTER_API_KEY_2", ""))
    hard_output_token_limit: int = 2000
    session_ttl_hours: int = 24
    allowed_origins: list[str] = field(
        default_factory=lambda: [o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
    )


def get_settings() -> Settings:
    return Settings()
