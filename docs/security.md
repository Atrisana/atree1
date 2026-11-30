# AF Intelligence — Security Architecture

1. **Single Master Access Key**: Hashed exclusively with Argon2id (`m=65536, t=3, p=4`) on the server. Plaintext keys are never logged, stored in browser storage, or bundled into frontend assets.
2. **Session Isolation**: Authenticated sessions emit `HttpOnly; Secure; SameSite=None; Partitioned` cookies backed by SHA-256 HMAC token hashes in the `access_sessions` table.
3. **Brute-Force Protection**: IP-scoped sliding-window rate limiter locks repeated invalid verification attempts (5 failures in 15 minutes -> 15-minute lockout).
4. **Key Rotation**: Rotating the master key or triggering session revocation immediately invalidates every active row in `access_sessions`.
5. **CSRF Protection**: State-changing endpoints verify either matching `Origin`/`Host` or explicit `X-Requested-With: AF-Intelligence`.
6. **Secret Confinement**: Runtime-configured Upstox and OpenRouter tokens are encrypted at rest with AES-256-GCM and never returned by any API endpoint.
7. **Report Path Confinement**: Private PDF/Excel downloads validate resolved paths against the private reports directory boundary before streaming.
8. **Read-Only Market Access**: Zero trading, order placement, or broker mutation endpoints exist in the codebase.
