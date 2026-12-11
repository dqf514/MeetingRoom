import smtplib
from email.headerregistry import Address
from email.message import EmailMessage

from .models import SystemSetting
from .security import decrypt


def send_email(settings: SystemSetting, recipient: str, subject: str, content: str) -> None:
    if not settings.smtp_host.strip() or not settings.smtp_username.strip() or not settings.smtp_password_enc:
        raise ValueError("请先完整配置 SMTP 主机、用户名和授权码")
    message = EmailMessage()
    message["From"] = str(Address(display_name=settings.smtp_from_name, addr_spec=settings.smtp_username))
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(content)
    smtp_class = smtplib.SMTP_SSL if settings.smtp_security == "SSL" else smtplib.SMTP
    with smtp_class(settings.smtp_host, settings.smtp_port, timeout=15) as client:
        if settings.smtp_security == "STARTTLS":
            client.starttls()
        client.login(settings.smtp_username, decrypt(settings.smtp_password_enc))
        client.send_message(message)
