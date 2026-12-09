import base64
import json
import secrets
import time

from app.db import SessionLocal
from app.models import Recording
from app.security import sign


def signed_headers(key: str, secret: str, method: str, path: str, query: str = "", body: bytes = b"", **overrides):
    timestamp = overrides.pop("timestamp", str(int(time.time())))
    nonce = overrides.pop("nonce", secrets.token_urlsafe(12))
    signature = overrides.pop("signature", sign(secret, method, path, query, timestamp, nonce, body))
    headers = {
        "X-Api-Key": key,
        "X-Timestamp": timestamp,
        "X-Nonce": nonce,
        "X-Signature": signature,
    }
    headers.update(overrides)
    return headers


def test_health_reports_all_checks(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert {check["name"] for check in payload["checks"]} == {"database", "livekit", "egress", "storage"}


def test_create_meeting_requires_credentials(client):
    response = client.post("/api/v1/meetings", json={"title": "x", "host_name": "y"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_create_meeting_is_idempotent(client, staff_headers):
    headers = {**staff_headers, "Idempotency-Key": "abc-123"}
    first = client.post("/api/v1/meetings", headers=headers, json={"title": "幂等会议", "host_name": "主持人"})
    second = client.post("/api/v1/meetings", headers=headers, json={"title": "幂等会议", "host_name": "主持人"})
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["meeting_code"] == second.json()["meeting_code"]
    assert len(first.json()["meeting_code"]) == 9
    assert first.json()["room_name"].startswith("t_default_")


def test_join_flow(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)

    wrong = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "000000", "display_name": "张三"},
    )
    assert wrong.status_code == 403
    assert wrong.json()["error"]["code"] == "invalid_password"

    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三", "client": "web"},
    )
    assert joined.status_code == 200
    payload = joined.json()
    assert payload["participant"]["role"] == "participant"
    assert payload["meeting"]["status"] == "active"

    claims = json.loads(base64.urlsafe_b64decode(payload["token"].split(".")[1] + "==").decode())
    assert claims["tenant_id"]
    assert claims["meeting_code"] == meeting["meeting_code"]
    assert claims["role"] == "participant"
    assert claims["video"]["roomJoin"] is True
    assert claims["video"]["room"] == meeting["room_name"]

    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    assert host.status_code == 200
    assert host.json()["participant"]["role"] == "host"


def test_locked_meeting_rejects_new_participants(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.patch(f"/api/v1/meetings/{meeting['meeting_code']}", headers=host_headers(meeting), json={"locked": True})

    blocked = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "李四"},
    )
    assert blocked.status_code == 423
    assert blocked.json()["error"]["code"] == "meeting_locked"

    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    assert host.status_code == 200


def test_ended_meeting_rejects_join(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    ended = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/end", headers=host_headers(meeting))
    assert ended.status_code == 200
    assert ended.json()["status"] == "ended"

    late = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "迟到者"},
    )
    assert late.status_code == 410
    assert late.json()["error"]["code"] == "meeting_ended"


def test_host_token_is_required_for_meeting_admin(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    forbidden = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/end")
    assert forbidden.status_code == 401
    wrong_token = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/end",
        headers={"X-Host-Token": "not-the-token"},
    )
    assert wrong_token.status_code == 401


def test_api_key_signature_flow(client, staff_headers):
    created = client.post("/api/v1/api-keys", headers=staff_headers, json={"name": "OA 集成"})
    assert created.status_code == 201
    key = created.json()["key"]
    secret = created.json()["secret"]

    ok = client.get("/api/v1/meetings", headers=signed_headers(key, secret, "GET", "/api/v1/meetings"))
    assert ok.status_code == 200

    bad_signature = client.get(
        "/api/v1/meetings",
        headers=signed_headers(key, secret, "GET", "/api/v1/meetings", signature="deadbeef"),
    )
    assert bad_signature.status_code == 401
    assert bad_signature.json()["error"]["code"] == "invalid_signature"

    expired = client.get(
        "/api/v1/meetings",
        headers=signed_headers(key, secret, "GET", "/api/v1/meetings", timestamp=str(int(time.time()) - 3600)),
    )
    assert expired.status_code == 401
    assert expired.json()["error"]["code"] == "signature_expired"

    nonce = secrets.token_urlsafe(12)
    first = client.get("/api/v1/meetings", headers=signed_headers(key, secret, "GET", "/api/v1/meetings", nonce=nonce))
    replay = client.get("/api/v1/meetings", headers=signed_headers(key, secret, "GET", "/api/v1/meetings", nonce=nonce))
    assert first.status_code == 200
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "nonce_reused"

    unknown_key = client.get(
        "/api/v1/meetings",
        headers=signed_headers("mrk_unknown", secret, "GET", "/api/v1/meetings"),
    )
    assert unknown_key.status_code == 401


def test_signed_post_body_is_covered_by_signature(client, staff_headers):
    created = client.post("/api/v1/api-keys", headers=staff_headers, json={"name": "签名校验"})
    key, secret = created.json()["key"], created.json()["secret"]
    body = json.dumps({"title": "集成创建", "host_name": "OA"}).encode()

    good = client.post(
        "/api/v1/meetings",
        content=body,
        headers={
            **signed_headers(key, secret, "POST", "/api/v1/meetings", body=body),
            "Content-Type": "application/json",
        },
    )
    assert good.status_code == 201

    tampered = client.post(
        "/api/v1/meetings",
        content=json.dumps({"title": "被篡改", "host_name": "OA"}).encode(),
        headers={
            **signed_headers(key, secret, "POST", "/api/v1/meetings", body=body),
            "Content-Type": "application/json",
        },
    )
    assert tampered.status_code == 401


def test_webhook_subscription_validation(client, staff_headers):
    unknown_event = client.post(
        "/api/v1/webhooks",
        headers=staff_headers,
        json={"url": "https://example.com/hook", "events": ["meeting.exploded"]},
    )
    assert unknown_event.status_code == 422

    created = client.post(
        "/api/v1/webhooks",
        headers=staff_headers,
        json={"url": "https://example.com/hook", "events": ["meeting.started", "recording.ready"]},
    )
    assert created.status_code == 201
    assert created.json()["events"] == ["meeting.started", "recording.ready"]

    listed = client.get("/api/v1/webhooks", headers=staff_headers)
    assert any(item["id"] == created.json()["id"] for item in listed.json()["items"])

    deleted = client.delete(f"/api/v1/webhooks/{created.json()['id']}", headers=staff_headers)
    assert deleted.status_code == 204


def test_recording_lifecycle(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    not_started = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/recordings",
        headers=host_headers(meeting),
        json={"layout": "grid"},
    )
    assert not_started.status_code == 409

    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    started = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/recordings",
        headers=host_headers(meeting),
        json={"layout": "grid"},
    )
    assert started.status_code == 201
    recording_id = started.json()["id"]

    invalid_layout = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/recordings",
        headers=host_headers(meeting),
        json={"layout": "mosaic"},
    )
    assert invalid_layout.status_code == 422

    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.status = "completed"
        recording.duration_sec = 90
        recording.size_bytes = 1024
        db.commit()

    detail = client.get(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting))
    assert detail.status_code == 200
    assert detail.json()["download_url"].startswith("https://storage.local/")
    assert detail.json()["duration_sec"] == 90

    listed = client.get("/api/v1/recordings", headers=staff_headers, params={"meeting_code": meeting["meeting_code"]})
    assert listed.status_code == 200
    assert any(item["id"] == recording_id for item in listed.json()["items"])

    removed = client.delete(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting))
    assert removed.status_code == 204


def test_usage_aggregates_sessions(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    usage = client.get("/api/v1/usage", headers=staff_headers)
    assert usage.status_code == 200
    payload = usage.json()
    assert payload["participant_minutes"] >= 0
    assert payload["meetings_count"] >= 1
    assert isinstance(payload["series"], list)


def test_tenant_endpoint(client, staff_headers):
    response = client.get("/api/v1/tenant", headers=staff_headers)
    assert response.status_code == 200
    assert response.json()["slug"] == "default"


def create_meeting_for(client, staff_headers, title="测试会议"):
    response = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={"title": title, "host_name": "主持人", "max_participants": 10},
    )
    assert response.status_code == 201, response.text
    return response.json()


def host_headers(meeting):
    return {"X-Host-Token": meeting["host_token"]}
