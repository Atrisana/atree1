"""AF Intelligence FastAPI Application Entry Point."""
from __future__ import annotations

from datetime import datetime, timezone
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.config import get_settings
from app.security.auth import MasterKeyManager, RateLimiter

settings = get_settings()
app = FastAPI(title="AF Intelligence API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Requested-With"],
)

key_manager = MasterKeyManager()
rate_limiter = RateLimiter()


class VerifyKeyRequest(BaseModel):
    master_key: str


@app.get("/api/v1/health")
def health_check():
    return {
        "status": "ok",
        "service": settings.app_name,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/api/v1/access/verify")
def verify_master_key(payload: VerifyKeyRequest, request: Request):
    ip = request.client.host if request.client else "unknown"
    allowed, retry_after = rate_limiter.check_allowed(ip)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Too many attempts. Retry in {retry_after}s.")
    if not settings.master_access_key:
        raise HTTPException(status_code=503, detail="Master access key not configured in environment.")
    hashed = key_manager.hash_key(settings.master_access_key)
    if not key_manager.verify_key(payload.master_key, hashed):
        locked, remaining = rate_limiter.record_failure(ip)
        raise HTTPException(
            status_code=429 if locked else 401,
            detail="Account temporarily locked." if locked else f"Invalid key. {remaining} attempts remaining.",
        )
    rate_limiter.clear(ip)
    return {"authenticated": True}
