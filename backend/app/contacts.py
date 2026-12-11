import re

from .errors import AppError


def normalize_contacts(email: str, phone: str) -> tuple[str, str]:
    normalized_email = email.strip().lower()
    normalized_phone = re.sub(r"[\s-]", "", phone)
    if normalized_email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized_email):
        raise AppError("invalid_email", "邮箱格式不正确", 422)
    if normalized_phone and not re.fullmatch(r"\+?[0-9]{5,20}", normalized_phone):
        raise AppError("invalid_phone", "手机号格式不正确，应为 5–20 位数字，可带国际区号", 422)
    return normalized_email, normalized_phone
