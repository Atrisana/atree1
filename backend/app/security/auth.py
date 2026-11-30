"""Master Access Key Authentication, Argon2id Hashing, Rate Limiting, and Session Lifecycle."""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from dataclasses import dataclass
from typing import Dict, Optional, Tuple


class MasterKeyManager:
    """Supports Argon2id (via argon2-cffi in production) with scrypt fallback in stdlib-only environments."""

    def __init__(self) -> None:
        try:
            from argon2 import PasswordHasher, Type  # type: ignore
            self._argon = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4, type=Type.ID)
        except ImportError:
            self._argon = None

    def hash_key(self, plain_key: str) -> str:
        if self._argon is not None:
            return self._argon.hash(plain_key)
        salt = secrets.token_bytes(16)
        dk = hashlib.scrypt(plain_key.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
        return f"scrypt${salt.hex()}${dk.hex()}"

    def verify_key(self, plain_key: str, encoded_hash: str) -> bool:
        if encoded_hash.startswith("$argon2") and self._argon is not None:
            try:
                return bool(self._argon.verify(encoded_hash, plain_key))
            except Exception:
                return False
        if encoded_hash.startswith("scrypt$"):
            try:
                _, salt_hex, dk_hex = encoded_hash.split("$")
                derived = hashlib.scrypt(
                    plain_key.encode("utf-8"), salt=bytes.fromhex(salt_hex), n=16384, r=8, p=1, dklen=32
                )
                return hmac.compare_digest(derived, bytes.fromhex(dk_hex))
            except Exception:
                return False
        return False


@dataclass
class AttemptState:
    failures: int
    first_failure_ts: float
    locked_until: Optional[float] = None


class RateLimiter:
    def __init__(self, max_attempts: int = 5, window_sec: int = 900) -> None:
        self.max_attempts = max_attempts
        self.window_sec = window_sec
        self._records: Dict[str, AttemptState] = {}

    def check_allowed(self, ip: str) -> Tuple[bool, int]:
        now = time.time()
        rec = self._records.get(ip)
        if not rec:
            return True, 0
        if rec.locked_until and now < rec.locked_until:
            return False, int(rec.locked_until - now) + 1
        if now - rec.first_failure_ts > self.window_sec:
            self._records.pop(ip, None)
            return True, 0
        return True, 0

    def record_failure(self, ip: str) -> Tuple[bool, int]:
        now = time.time()
        rec = self._records.get(ip)
        if not rec or now - rec.first_failure_ts > self.window_sec:
            rec = AttemptState(failures=1, first_failure_ts=now)
        else:
            rec.failures += 1
        if rec.failures >= self.max_attempts:
            rec.locked_until = now + self.window_sec
            self._records[ip] = rec
            return True, 0
        self._records[ip] = rec
        return False, self.max_attempts - rec.failures

    def clear(self, ip: str) -> None:
        self._records.pop(ip, None)
