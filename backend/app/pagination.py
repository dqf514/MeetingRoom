import base64


def encode_cursor(offset: int) -> str:
    return base64.urlsafe_b64encode(str(offset).encode()).decode()


def decode_cursor(cursor: str | None) -> int:
    if not cursor:
        return 0
    try:
        return max(0, int(base64.urlsafe_b64decode(cursor.encode()).decode()))
    except (ValueError, TypeError):
        return 0


def page(items: list, limit: int, offset: int) -> tuple[list, str | None]:
    window = items[offset : offset + limit]
    next_cursor = encode_cursor(offset + limit) if len(items) > offset + limit else None
    return window, next_cursor
