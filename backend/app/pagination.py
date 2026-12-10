import base64

from .errors import AppError


def encode_cursor(offset: int) -> str:
    return base64.urlsafe_b64encode(str(offset).encode()).decode()


def decode_cursor(cursor: str | None) -> int:
    if not cursor:
        return 0
    try:
        value = int(base64.urlsafe_b64decode(cursor.encode()).decode())
        if value < 0:
            raise ValueError("negative offset")
        return value
    except (ValueError, TypeError, UnicodeDecodeError) as exc:
        raise AppError("invalid_cursor", "分页游标无效，请重新加载列表", 422) from exc
