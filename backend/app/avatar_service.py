import base64
import binascii

from .config import get_settings
from .errors import AppError
from .models import User

AVATAR_MIME_TYPES = {"image/png", "image/jpeg", "image/webp"}
MAX_AVATAR_BYTES = 1024 * 1024


def user_avatar_url(user: User) -> str:
    if not user.avatar_data:
        return ""
    return f"{get_settings().web_base_url.rstrip('/')}/api/v1/users/{user.id}/avatar?v={user.avatar_version}"


def decode_avatar(content_base64: str) -> tuple[bytes, str]:
    encoded = content_base64.strip()
    mime_type = ""
    if encoded.startswith("data:"):
        header, separator, encoded = encoded.partition(",")
        if not separator:
            raise AppError("invalid_avatar", "头像内容无法解析", 422)
        mime_type = header[5:].split(";", 1)[0].lower()
    if mime_type not in AVATAR_MIME_TYPES:
        raise AppError("invalid_avatar_type", "头像仅支持 PNG、JPEG 或 WebP 格式", 422)
    try:
        content = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AppError("invalid_avatar", "头像内容无法解析", 422) from exc
    if not content or len(content) > MAX_AVATAR_BYTES:
        raise AppError("avatar_too_large", "裁剪后的头像不能超过 1 MB", 413)
    return content, mime_type
