import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from .config import get_settings

PBKDF2_ROUNDS = 200_000
SIGNATURE_WINDOW_SECONDS = 300


def hash_secret(value: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac("sha256", value.encode(), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${salt.hex()}${derived.hex()}"


def verify_secret(value: str, stored: str) -> bool:
    try:
        algorithm, rounds, salt_hex, derived_hex = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        derived = hashlib.pbkdf2_hmac("sha256", value.encode(), bytes.fromhex(salt_hex), int(rounds))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(derived.hex(), derived_hex)


@lru_cache
def _fernet() -> Fernet:
    key = get_settings().app_secret_key
    if not key:
        raise RuntimeError("APP_SECRET_KEY 未配置，请先运行 python scripts/bootstrap.py")
    return Fernet(key.encode())


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken as exc:
        raise RuntimeError("密钥解密失败，APP_SECRET_KEY 与数据不匹配") from exc


def signing_string(method: str, path: str, query: str, timestamp: str, nonce: str, body: bytes) -> str:
    body_hash = hashlib.sha256(body).hexdigest()
    return "\n".join([method.upper(), path, query, timestamp, nonce, body_hash])


def sign(secret: str, method: str, path: str, query: str, timestamp: str, nonce: str, body: bytes) -> str:
    payload = signing_string(method, path, query, timestamp, nonce, body)
    return hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


def verify_signature(secret: str, method: str, path: str, query: str, timestamp: str, nonce: str, body: bytes, provided: str) -> bool:
    expected = sign(secret, method, path, query, timestamp, nonce, body)
    return hmac.compare_digest(expected, provided)


def timestamp_is_fresh(timestamp: str) -> bool:
    try:
        value = int(timestamp)
    except (TypeError, ValueError):
        return False
    return abs(int(time.time()) - value) <= SIGNATURE_WINDOW_SECONDS


class NonceStore:
    """Replay protection for signed API requests. In-memory: single node only."""

    def __init__(self) -> None:
        self._seen: dict[str, float] = {}

    def claim(self, nonce: str, ttl: int = SIGNATURE_WINDOW_SECONDS * 2) -> bool:
        now = time.time()
        if len(self._seen) > 10_000:
            self._seen = {key: expiry for key, expiry in self._seen.items() if expiry > now}
        if self._seen.get(nonce, 0) > now:
            return False
        self._seen[nonce] = now + ttl
        return True


class RateLimiter:
    """Sliding window limiter. In-memory: single node only."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str, limit: int, window_seconds: int) -> bool:
        now = time.time()
        bucket = self._hits[key]
        while bucket and bucket[0] <= now - window_seconds:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(now)
        return True


nonce_store = NonceStore()
rate_limiter = RateLimiter()


def client_ip(request) -> str:
    direct = request.client.host if request.client else "unknown"
    if direct not in get_settings().trusted_proxy_list:
        return direct
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return direct
