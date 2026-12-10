from sqlalchemy.orm import Session

from .models import SystemSetting


def get_system_settings(db: Session, tenant_id: str) -> SystemSetting:
    settings = db.get(SystemSetting, tenant_id)
    if settings is None:
        settings = SystemSetting(tenant_id=tenant_id)
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings
