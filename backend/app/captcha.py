import hashlib
import hmac
import secrets
import time
from dataclasses import dataclass

from .schemas import CaptchaOut

_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_COLORS = ("#1d4ed8", "#334155", "#0f766e", "#7c3aed")
_TTL_SECONDS = 300


@dataclass
class _Challenge:
    answer_hash: str
    expires_at: float


_challenges: dict[str, _Challenge] = {}


def _answer_hash(challenge_id: str, answer: str) -> str:
    return hashlib.sha256(f"{challenge_id}:{answer.upper()}".encode()).hexdigest()


def _svg(answer: str) -> str:
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="156" height="48" viewBox="0 0 156 48" role="img" aria-label="验证码">',
        '<rect width="156" height="48" rx="10" fill="#f1f5f9"/>',
    ]
    for _ in range(5):
        x1, y1, x2, y2 = (secrets.randbelow(156) for _ in range(4))
        color = secrets.choice(_COLORS)
        parts.append(f'<path d="M{x1} {y1} Q{secrets.randbelow(156)} {secrets.randbelow(48)} {x2} {y2}" fill="none" stroke="{color}" stroke-opacity=".28" stroke-width="1.2"/>')
    for _ in range(18):
        parts.append(f'<circle cx="{secrets.randbelow(156)}" cy="{secrets.randbelow(48)}" r="1" fill="{secrets.choice(_COLORS)}" fill-opacity=".32"/>')
    for index, char in enumerate(answer):
        x = 18 + index * 27 + secrets.randbelow(5)
        y = 31 + secrets.randbelow(7)
        rotation = secrets.randbelow(41) - 20
        size = 24 + secrets.randbelow(5)
        color = secrets.choice(_COLORS)
        parts.append(f'<text x="{x}" y="{y}" transform="rotate({rotation} {x} {y})" fill="{color}" font-family="Arial, sans-serif" font-size="{size}" font-weight="700">{char}</text>')
    parts.append("</svg>")
    return "".join(parts)


def issue_captcha() -> CaptchaOut:
    now = time.monotonic()
    expired = [key for key, value in _challenges.items() if value.expires_at <= now]
    for key in expired:
        _challenges.pop(key, None)
    while len(_challenges) >= 1000:
        _challenges.pop(next(iter(_challenges)))

    challenge_id = secrets.token_urlsafe(24)
    answer = "".join(secrets.choice(_ALPHABET) for _ in range(5))
    _challenges[challenge_id] = _Challenge(_answer_hash(challenge_id, answer), now + _TTL_SECONDS)
    return CaptchaOut(id=challenge_id, svg=_svg(answer), expires_in=_TTL_SECONDS)


def consume_captcha(challenge_id: str, answer: str) -> bool:
    challenge = _challenges.pop(challenge_id, None)
    if challenge is None or challenge.expires_at <= time.monotonic():
        return False
    return hmac.compare_digest(challenge.answer_hash, _answer_hash(challenge_id, answer.strip()))
