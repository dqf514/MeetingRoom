"""SSO (bizSys → MeetingRoom) exchange tests.

The bizSys verify call is faked by replacing ``httpx.AsyncClient`` inside the
sso router — no real network access.
"""

import json

import httpx

from app.config import get_settings
from app.db import SessionLocal
from app.deps import default_tenant
from app.models import AuditLog, AuthSession, User
from app.security import hash_secret


def _envelope(data=None, code=0, message="ok"):
    return {"code": code, "message": message, "data": data}


def _response(status_code, payload):
    class _FakeResponse:
        def __init__(self):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            if self._payload is None:
                raise ValueError("no json")
            return self._payload

    return _FakeResponse()


def _ok_identity(**overrides):
    data = {
        "userId": 12,
        "username": "zhangsan",
        "name": "张三",
        "email": "zhangsan@hmvic.cn",
        "deptName": "模型中心",
    }
    data.update(overrides)
    return _response(200, _envelope(data))


def fake_verify(monkeypatch, handler):
    """Replace the httpx client used by the SSO router; returns a capture dict."""
    captured: dict = {}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json=None, headers=None):
            captured["url"] = url
            captured["body"] = json
            captured["headers"] = headers
            return handler(url, json, headers)

    monkeypatch.setattr("app.routers.sso.httpx.AsyncClient", FakeAsyncClient)
    return captured


def configure_sso(monkeypatch, **overrides):
    settings = get_settings()
    monkeypatch.setattr(settings, "bizsys_base_url", overrides.get("bizsys_base_url", "https://bizsys.test"))
    monkeypatch.setattr(settings, "bizsys_api_key", overrides.get("bizsys_api_key", "test-service-key"))
    monkeypatch.setattr(settings, "sso_auto_provision", overrides.get("sso_auto_provision", True))
    monkeypatch.setattr(settings, "sso_default_role", overrides.get("sso_default_role", "operator"))


def make_user(username, email="", display_name=None, active=True, role="operator"):
    with SessionLocal() as db:
        tenant = default_tenant(db)
        user = User(
            tenant_id=tenant.id,
            username=username,
            display_name=display_name or username,
            email=email,
            password_hash=hash_secret("unusable-test-password"),
            role=role,
            active=active,
            must_change_password=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user.id


def exchange(client, ticket="ticket-abc"):
    return client.post("/api/v1/auth/sso/exchange", json={"ticket": ticket})


def test_sso_exchange_maps_by_email(client, monkeypatch):
    user_id = make_user("zhangsan", email="zhangsan@hmvic.cn", display_name="旧名字")
    captured = fake_verify(monkeypatch, lambda url, body, headers: _ok_identity())
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["token"] and payload["expires_at"]
    assert payload["user"]["id"] == user_id
    assert payload["user"]["display_name"] == "张三"
    assert payload["user"]["email"] == "zhangsan@hmvic.cn"

    assert captured["url"] == "https://bizsys.test/api/v1/auth/sso/verify"
    assert captured["headers"]["X-API-Key"] == "test-service-key"
    assert captured["body"] == {"ticket": "ticket-abc"}

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {payload['token']}"})
    assert me.status_code == 200
    assert me.json()["id"] == user_id

    with SessionLocal() as db:
        session = db.query(AuthSession).filter(AuthSession.user_id == user_id).one()
        assert session.remember_me is False
        audit = db.query(AuditLog).filter(AuditLog.action == "auth.sso_login").order_by(AuditLog.created_at.desc()).first()
        assert audit is not None
        assert audit.detail.get("source") == "bizsys_sso"
        assert audit.detail.get("provisioned") is False
        assert "ticket-abc" not in json.dumps(audit.detail, ensure_ascii=False)


def test_sso_exchange_email_match_is_case_insensitive_and_syncs(client, monkeypatch):
    user_id = make_user("csync", email="CSync@hmvic.cn", display_name="张三")
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="csync", email="csync@hmvic.cn"))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 200, response.text
    assert response.json()["user"]["id"] == user_id
    assert response.json()["user"]["email"] == "csync@hmvic.cn"


def test_sso_exchange_username_fallback_does_not_sync_email(client, monkeypatch):
    user_id = make_user("lisi", email="lisi_old@hmvic.cn", display_name="旧名字")
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="lisi", email="lisi_new@hmvic.cn"))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["user"]["id"] == user_id
    assert payload["user"]["display_name"] == "张三"
    # username fallback must NOT overwrite the locally stored email
    assert payload["user"]["email"] == "lisi_old@hmvic.cn"


def test_sso_exchange_auto_provisions_new_user(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="wangwu", email="wangwu@hmvic.cn", name="王五"))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["user"]["username"] == "wangwu"
    assert payload["user"]["display_name"] == "王五"
    assert payload["user"]["role"] == "operator"
    assert payload["user"]["active"] is True
    assert payload["user"]["must_change_password"] is False

    with SessionLocal() as db:
        user = db.query(User).filter(User.username == "wangwu").one()
        assert user.email == "wangwu@hmvic.cn"
        assert user.password_hash.startswith("pbkdf2_sha256$")
        audit = db.query(AuditLog).filter(AuditLog.action == "auth.sso_login").order_by(AuditLog.created_at.desc()).first()
        assert audit.detail.get("provisioned") is True


def test_sso_exchange_provision_denied_when_disabled(client, monkeypatch):
    make_user("nobody-else")
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="guest", email="guest@hmvic.cn"))
    configure_sso(monkeypatch, sso_auto_provision=False)

    response = exchange(client)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "sso_provision_denied"


def test_sso_exchange_rejects_email_outside_allowed_domains(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="evil", email="evil@not-allowed.com"))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "email_domain_not_allowed"


def test_sso_exchange_rejects_ambiguous_email(client, monkeypatch):
    make_user("dup1", email="dup@hmvic.cn")
    make_user("dup2", email="dup@hmvic.cn")
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="dup1", email="dup@hmvic.cn"))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "sso_account_ambiguous"
    with SessionLocal() as db:
        audit = db.query(AuditLog).filter(AuditLog.action == "auth.sso_login_failed").one()
        assert audit.detail.get("reason") == "ambiguous_email"


def test_sso_exchange_rejects_disabled_local_account(client, monkeypatch):
    make_user("disabled.user", email="disabled@hmvic.cn", active=False)
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="disabled.user", email="disabled@hmvic.cn"))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "sso_account_disabled"


def test_sso_exchange_ticket_invalid_and_missing(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _response(400, _envelope(code=20024, message="票据无效")))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "sso_ticket_invalid"

    assert client.post("/api/v1/auth/sso/exchange", json={}).status_code == 422
    assert client.post("/api/v1/auth/sso/exchange", json={"ticket": ""}).status_code == 422


def test_sso_exchange_identity_source_account_disabled(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _response(403, _envelope(code=20026, message="账号已停用")))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "sso_account_disabled"


def test_sso_exchange_verify_unauthorized_is_fail_closed(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _response(401, _envelope(code=20025, message="鉴权失败")))
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "sso_verify_unauthorized"


def test_sso_exchange_network_error_is_fail_closed(client, monkeypatch):
    def handler(url, body, headers):
        raise httpx.ConnectError("connection refused")

    fake_verify(monkeypatch, handler)
    configure_sso(monkeypatch)

    response = exchange(client)
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "sso_verify_unavailable"


def test_sso_exchange_not_configured(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity())
    configure_sso(monkeypatch, bizsys_base_url="", bizsys_api_key="")

    response = exchange(client)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "sso_not_configured"


def test_sso_exchange_rate_limited_per_ip(client, monkeypatch):
    fake_verify(monkeypatch, lambda url, body, headers: _ok_identity(username="ratelimit", email="ratelimit@hmvic.cn"))
    configure_sso(monkeypatch)

    for _ in range(10):
        assert exchange(client).status_code == 200
    blocked = exchange(client)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "too_many_attempts"
