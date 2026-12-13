import base64
import json
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import jwt
import pytest

from app.ai_providers import max_audio_seconds
from app.ai_service import _extract_audio, _meeting_context, _meeting_screenshots, _summarize, _transcribe, discover_models, process_meeting_ai, process_recording_ai, test_model_connection as check_model_connection
from app.db import SessionLocal
from app.maintenance import close_empty_meetings, purge_deleted_recordings
from app.minutes_service import screenshot_gallery_html
from app.models import AIModel, AIUsage, AuditLog, AuthSession, ChatMessage, Meeting, MeetingReminder, ParticipantSession, Recording, SystemSetting, utcnow
from app.reminder_service import process_due_reminders
from app.routers.webhooks import _handle_livekit_event
from app.security import client_ip, encrypt, sign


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
    ping = client.get("/api/v1/ping")
    assert ping.status_code == 200 and ping.json()["ok"] is True


def test_create_meeting_requires_credentials(client):
    response = client.post("/api/v1/meetings", json={"title": "x", "host_name": "y"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "login_required"


def test_desktop_remembered_session_is_long_lived_and_renewed(client):
    challenge = client.get("/api/v1/auth/captcha").json()
    answer = "".join(re.findall(r"<text[^>]*>([A-Z0-9])</text>", challenge["svg"]))
    logged_in = client.post("/api/v1/auth/login", json={
        "username": "admin",
        "password": "test-admin-password",
        "captcha_id": challenge["id"],
        "captcha_answer": answer,
        "remember_me": True,
    })
    assert logged_in.status_code == 200, logged_in.text
    token = logged_in.json()["token"]
    assert datetime.fromisoformat(logged_in.json()["expires_at"]) > datetime.now(timezone.utc) + timedelta(days=300)
    with SessionLocal() as db:
        session = db.query(AuthSession).filter(AuthSession.remember_me.is_(True)).one()
        session.last_used_at = utcnow() - timedelta(minutes=2)
        session.expires_at = utcnow() + timedelta(days=1)
        db.commit()

    current = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert current.status_code == 200
    with SessionLocal() as db:
        session = db.query(AuthSession).filter(AuthSession.remember_me.is_(True)).one()
        assert session.expires_at > utcnow() + timedelta(days=300)
    assert client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {token}"}).status_code == 204
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_create_meeting_is_idempotent(client, staff_headers):
    headers = {**staff_headers, "Idempotency-Key": "abc-123"}
    first = client.post("/api/v1/meetings", headers=headers, json={"title": "幂等会议", "host_name": "主持人"})
    second = client.post("/api/v1/meetings", headers=headers, json={"title": "幂等会议", "host_name": "主持人"})
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["meeting_code"] == second.json()["meeting_code"]
    assert len(first.json()["meeting_code"]) == 9
    assert first.json()["max_participants"] == 10
    assert first.json()["camera_enabled"] is False
    assert first.json()["room_name"].startswith("t_default_")


def test_camera_permission_defaults_disabled_and_updates_live_grants(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    assert joined.status_code == 200, joined.text
    claims = jwt.decode(joined.json()["token"], options={"verify_signature": False})
    sources = claims["video"]["canPublishSources"]
    assert "microphone" in sources and "camera" not in sources

    notifications = []
    async def fake_notify(room_name):
        notifications.append(room_name)

    monkeypatch.setattr("app.routers.meetings.lk.notify_meeting_settings_changed", fake_notify)
    enabled = client.patch(
        f"/api/v1/meetings/{meeting['meeting_code']}",
        headers=host_headers(meeting),
        json={"camera_enabled": True},
    )
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["camera_enabled"] is True
    rejoined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    updated_claims = jwt.decode(rejoined.json()["token"], options={"verify_signature": False})
    assert "camera" in updated_claims["video"]["canPublishSources"]

    disabled = client.patch(
        f"/api/v1/meetings/{meeting['meeting_code']}",
        headers=host_headers(meeting),
        json={"camera_enabled": False},
    )
    assert disabled.status_code == 200
    assert disabled.json()["camera_enabled"] is False
    assert notifications == [meeting["room_name"], meeting["room_name"]]


def test_meeting_host_account_assignment_and_edit(client, staff_headers):
    options = client.get("/api/v1/users/options", headers=staff_headers)
    assert options.status_code == 200, options.text
    admin = next(item for item in options.json()["items"] if item["username"] == "admin")
    created_user = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "meeting_host", "display_name": "指定主持人", "password": "host-password", "role": "operator"},
    )
    assert created_user.status_code == 201
    host_user = created_user.json()
    created = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={"title": "账号主持会议", "description": "评审项目进度与下一阶段计划", "host_user_id": host_user["id"], "password_required": True},
    )
    assert created.status_code == 201, created.text
    meeting = created.json()
    assert meeting["host_name"] == "指定主持人"
    assert meeting["description"] == "评审项目进度与下一阶段计划"
    with SessionLocal() as db:
        stored = db.get(Meeting, meeting["id"])
        assert stored.owner_id == host_user["id"]
        assert stored.description == "评审项目进度与下一阶段计划"

    updated = client.patch(
        f"/api/v1/meetings/{meeting['meeting_code']}",
        headers=staff_headers,
        json={"title": "修改后的会议", "host_user_id": admin["id"], "recording_enabled": False, "screen_share_enabled": False},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["title"] == "修改后的会议"
    assert updated.json()["host_name"] == admin["display_name"]
    assert updated.json()["recording_enabled"] is False
    assert updated.json()["screen_share_enabled"] is False

    reset = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/password/reset", headers=staff_headers)
    assert reset.status_code == 200, reset.text
    new_password = reset.json()["password"]
    assert len(new_password) == 6 and new_password.isdigit()
    old_login = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "旧密码成员"},
    )
    assert old_login.status_code == 403
    new_login = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": new_password, "display_name": "新密码成员"},
    )
    assert new_login.status_code == 200, new_login.text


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
    assert payload["meeting_password"] == meeting["password"]
    public_meeting = client.get(f"/api/v1/meetings/{meeting['meeting_code']}").json()
    assert "meeting_password" not in public_meeting and "password" not in public_meeting

    claims = json.loads(base64.urlsafe_b64decode(payload["token"].split(".")[1] + "==").decode())
    assert claims["tenant_id"]
    assert claims["meeting_code"] == meeting["meeting_code"]
    assert claims["role"] == "participant"
    assert claims["video"]["roomJoin"] is True
    assert claims["video"]["room"] == meeting["room_name"]
    assert claims["video"]["canPublish"] is True
    assert claims["video"]["canPublishData"] is False
    assert set(claims["video"]["canPublishSources"]) == {"microphone", "screen_share", "screen_share_audio"}

    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    assert host.status_code == 200
    assert host.json()["participant"]["role"] == "host"
    host_claims = json.loads(base64.urlsafe_b64decode(host.json()["token"].split(".")[1] + "==").decode())
    assert host_claims["video"]["canPublish"] is True
    assert host_claims["video"]["canPublishData"] is True
    assert set(host_claims["video"]["canPublishSources"]) == {"microphone", "screen_share", "screen_share_audio"}


def test_microphone_invitation_grants_only_confirmed_participant(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "受邀成员"},
    )
    participant = joined.json()
    identity = participant["participant"]["identity"]
    path = f"/api/v1/meetings/{meeting['meeting_code']}/participants/{identity}/microphone-invitation"

    assert client.post(path).status_code == 401
    invitation = client.post(path, headers=host_headers(meeting))
    assert invitation.status_code == 200, invitation.text

    accepted = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/participants/{identity}/microphone",
        json={"invitation_token": invitation.json()["token"], "participant_token": participant["token"]},
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["allowed"] is True

    rejected = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/participants/{identity}/microphone",
        json={"invitation_token": invitation.json()["token"] + "tampered", "participant_token": participant["token"]},
    )
    assert rejected.status_code == 403


def test_host_transfer_rotates_credentials(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "原主持", "host_token": meeting["host_token"]},
    )
    guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "新主持"},
    )
    identity = guest.json()["participant"]["identity"]
    async def fake_participants(_room):
        return [SimpleNamespace(identity=identity, name="新主持")]

    monkeypatch.setattr("app.routers.meetings.lk.list_participants", fake_participants)
    transferred = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/participants/{identity}/host",
        headers=host_headers(meeting),
    )
    assert transferred.status_code == 200, transferred.text
    new_token = transferred.json()["host_token"]

    creator_while_host_online = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        headers=staff_headers,
        json={"password": meeting["password"], "display_name": "创建人", "host_token": meeting["host_token"]},
    )
    assert creator_while_host_online.status_code == 200
    assert creator_while_host_online.json()["participant"]["role"] == "participant"
    assert creator_while_host_online.json()["host_token"] is None

    old_host_rejoined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "原主持", "host_token": meeting["host_token"]},
    )
    assert old_host_rejoined.json()["participant"]["role"] == "participant"
    new_host_rejoined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "新主持", "host_token": new_token},
    )
    assert new_host_rejoined.json()["participant"]["role"] == "host"
    with SessionLocal() as db:
        current = db.get(Meeting, meeting["id"])
        assert current.host_identity == new_host_rejoined.json()["participant"]["identity"]
        assert current.owner_id is not None


def test_host_session_recovery_and_rejoin_use_current_identity(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    old_host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "原主持", "host_token": meeting["host_token"]},
    ).json()
    guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "新主持"},
    ).json()
    identity = guest["participant"]["identity"]

    async def fake_participants(_room):
        return [SimpleNamespace(identity=identity, name="新主持")]

    monkeypatch.setattr("app.routers.meetings.lk.list_participants", fake_participants)
    transferred = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/participants/{identity}/host",
        headers=host_headers(meeting),
    )
    assert transferred.status_code == 200, transferred.text
    recovery_path = f"/api/v1/meetings/{meeting['meeting_code']}/participants/{identity}/host-session"
    rejected = client.post(recovery_path, json={"participant_token": old_host["token"]})
    assert rejected.status_code == 403

    recovered = client.post(recovery_path, json={"participant_token": guest["token"]})
    assert recovered.status_code == 200, recovered.text
    recovered_token = recovered.json()["host_token"]
    assert recovered_token != transferred.json()["host_token"]
    role_updates = []

    async def record_role(_room, updated_identity, role, *_args):
        role_updates.append((updated_identity, role))

    monkeypatch.setattr("app.routers.meetings.lk.set_participant_role", record_role)
    rejoined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "新主持", "host_token": recovered_token},
    )
    assert rejoined.status_code == 200, rejoined.text
    assert rejoined.json()["participant"]["role"] == "host"
    assert rejoined.json()["participant"]["identity"] != identity
    assert role_updates[-1] == (identity, "participant")

    outdated = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "过期主持", "host_token": transferred.json()["host_token"]},
    )
    assert outdated.status_code == 200, outdated.text
    assert outdated.json()["participant"]["role"] == "participant"


def test_creator_reclaims_offline_host_and_retains_end_permission(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    original_host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "原主持", "host_token": meeting["host_token"]},
    ).json()
    guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "参会成员"},
    ).json()

    async def only_guest_online(_room):
        return [SimpleNamespace(identity=guest["participant"]["identity"], name="参会成员", attributes={})]

    monkeypatch.setattr("app.routers.meetings.lk.list_participants", only_guest_online)
    reentered_guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "同名参会成员"},
    )
    assert reentered_guest.status_code == 200
    assert reentered_guest.json()["participant"]["role"] == "participant"
    assert reentered_guest.json()["host_token"] is None

    creator = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        headers=staff_headers,
        json={"password": "", "display_name": "会议创建人"},
    )
    assert creator.status_code == 200, creator.text
    assert creator.json()["participant"]["role"] == "host"
    assert creator.json()["host_token"]
    assert creator.json()["participant"]["identity"] != original_host["participant"]["identity"]
    with SessionLocal() as db:
        current = db.get(Meeting, meeting["id"])
        assert current.host_identity == creator.json()["participant"]["identity"]
        assert current.host_name == "会议创建人"

    ended = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/end", headers=staff_headers)
    assert ended.status_code == 200, ended.text
    assert ended.json()["status"] == "ended"


def test_screen_share_can_be_disabled(client, staff_headers):
    created = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={"title": "禁共享会议", "host_name": "主持人", "screen_share_enabled": False, "camera_enabled": True},
    )
    meeting = created.json()
    assert meeting["screen_share_enabled"] is False
    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    claims = json.loads(base64.urlsafe_b64decode(joined.json()["token"].split(".")[1] + "==").decode())
    assert set(claims["video"]["canPublishSources"]) == {"camera", "microphone", "screen_share", "screen_share_audio"}
    guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "普通参会者"},
    )
    guest_claims = json.loads(base64.urlsafe_b64decode(guest.json()["token"].split(".")[1] + "==").decode())
    assert set(guest_claims["video"]["canPublishSources"]) == {"camera", "microphone"}


def test_join_meeting_without_password(client, staff_headers):
    created = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={"title": "公开交流会", "host_name": "主持人", "password_required": False},
    )
    assert created.status_code == 201, created.text
    meeting = created.json()
    assert meeting["password"] == ""
    assert meeting["password_required"] is False

    public = client.get(f"/api/v1/meetings/{meeting['meeting_code']}")
    assert public.status_code == 200
    assert public.json()["password_required"] is False

    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "访客", "client": "web"},
    )
    assert joined.status_code == 200, joined.text
    assert joined.json()["participant"]["role"] == "participant"
    assert joined.json()["meeting"]["password_required"] is False


def test_first_host_join_starts_recording_once(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    for _ in range(2):
        joined = client.post(
            f"/api/v1/meetings/{meeting['meeting_code']}/join",
            json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
        )
        assert joined.status_code == 200
    with SessionLocal() as db:
        recordings = db.query(Recording).filter(Recording.meeting_id == meeting["id"]).all()
        assert len(recordings) == 1
        assert db.get(Meeting, meeting["id"]).recording_auto_started is True


def test_chat_poll_and_checkin_are_recorded(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "参会成员"},
    )
    participant = joined.json()
    headers = {"X-Participant-Token": participant["token"]}
    code = meeting["meeting_code"]

    sent = client.post(f"/api/v1/meetings/{code}/chat", headers=headers, json={"content": "大家好 👋 https://example.com"})
    assert sent.status_code == 201, sent.text
    invalid_file = client.post(
        f"/api/v1/meetings/{code}/chat/file",
        headers=headers,
        json={"file_name": "payload.exe", "content_base64": "QUJD"},
    )
    assert invalid_file.status_code == 422
    uploaded = client.post(
        f"/api/v1/meetings/{code}/chat/file",
        headers=headers,
        json={"file_name": "notes.txt", "content_base64": "QUJD"},
    )
    assert uploaded.status_code == 201, uploaded.text
    assert uploaded.json()["download_url"].startswith("https://storage.local/")

    poll = client.post(f"/api/v1/meetings/{code}/polls", headers=host_headers(meeting), json={"question": "周五评审？", "options": ["可以", "不可以"]})
    assert poll.status_code == 201
    poll_id = poll.json()["id"]
    voted = client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/votes", headers=headers, json={"option_index": 0})
    assert voted.status_code == 201
    assert client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/votes", headers=headers, json={"option_index": 1}).status_code == 409
    assert client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/close", headers=host_headers(meeting)).status_code == 200

    checkin = client.post(f"/api/v1/meetings/{code}/checkin", headers=host_headers(meeting), json={"duration_seconds": 60})
    assert checkin.status_code == 201
    responded = client.post(f"/api/v1/meetings/{code}/checkin/{checkin.json()['id']}", headers=headers)
    assert responded.status_code == 201
    assert client.post(f"/api/v1/meetings/{code}/checkin/{checkin.json()['id']}", headers=headers).status_code == 409

    activities = client.get(f"/api/v1/meetings/{code}/activities", headers=host_headers(meeting))
    kinds = {item["kind"] for item in activities.json()["items"]}
    assert {"chat", "chat_file", "poll", "poll_vote", "checkin", "checkin_response"}.issubset(kinds)


def test_poll_anonymity_abstention_and_named_results(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
    ).json()
    guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "参会成员"},
    ).json()
    code = meeting["meeting_code"]
    guest_headers = {"X-Participant-Token": guest["token"]}
    host_participant_headers = {"X-Participant-Token": host["token"]}

    created = client.post(
        f"/api/v1/meetings/{code}/polls",
        headers=host_headers(meeting),
        json={"question": "匿名方案投票", "options": ["方案 A", "方案 B"], "anonymous": True},
    )
    assert created.status_code == 201
    poll_id = created.json()["id"]
    initial = client.get(f"/api/v1/meetings/{code}/collaboration", headers=guest_headers).json()["active_poll"]
    assert initial["anonymous"] is True
    assert initial["options"][-1] == "弃权（都可以）"
    abstain_index = len(initial["options"]) - 1
    voted = client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/votes", headers=guest_headers, json={"option_index": abstain_index})
    assert voted.status_code == 201, voted.text

    host_view = client.get(f"/api/v1/meetings/{code}/collaboration", headers=host_participant_headers).json()["active_poll"]
    assert host_view["votes"][abstain_index] == 1
    assert host_view["ballots"] == []
    activities = client.get(f"/api/v1/meetings/{code}/activities", headers=host_headers(meeting)).json()["items"]
    anonymous_vote = next(item for item in activities if item["kind"] == "poll_vote" and item["payload"]["poll_id"] == poll_id)
    assert anonymous_vote["actor_name"] == "匿名参会者"
    assert anonymous_vote["actor_identity"] == "anonymous"
    assert client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/close", headers=host_headers(meeting)).status_code == 200

    named = client.post(
        f"/api/v1/meetings/{code}/polls",
        headers=host_headers(meeting),
        json={"question": "实名方案投票", "options": ["方案 A", "方案 B"], "anonymous": False},
    )
    named_id = named.json()["id"]
    assert client.post(f"/api/v1/meetings/{code}/polls/{named_id}/votes", headers=guest_headers, json={"option_index": 0}).status_code == 201
    named_view = client.get(f"/api/v1/meetings/{code}/collaboration", headers=host_participant_headers).json()["active_poll"]
    assert named_view["anonymous"] is False
    assert named_view["ballots"] == [{"identity": guest["participant"]["identity"], "name": "参会成员", "option_index": 0, "created_at": named_view["ballots"][0]["created_at"]}]


def test_annotation_permissions_collaboration_and_clear(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": "", "display_name": "主持人", "host_token": meeting["host_token"]},
    ).json()
    guest = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "共享成员"},
    ).json()
    code = meeting["meeting_code"]
    headers = {"X-Participant-Token": guest["token"]}
    annotation = {"kind": "pen", "color": "#2563eb", "width": 4, "points": [[0.1, 0.1], [0.5, 0.6]], "text": ""}
    assert client.post(f"/api/v1/meetings/{code}/annotations", headers=headers, json=annotation).status_code == 403

    enabled = client.put(f"/api/v1/meetings/{code}/annotations/settings", headers=host_headers(meeting), json={"enabled": True})
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["enabled"] is True
    created = client.post(f"/api/v1/meetings/{code}/annotations", headers=headers, json=annotation)
    assert created.status_code == 201, created.text
    annotation_id = created.json()["id"]
    assert created.json()["author_name"] == "共享成员"
    listed = client.get(f"/api/v1/meetings/{code}/annotations", headers=headers)
    assert len(listed.json()["items"]) == 1
    assert client.delete(f"/api/v1/meetings/{code}/annotations/{annotation_id}", headers=headers).status_code == 200

    assert client.post(f"/api/v1/meetings/{code}/annotations", headers=headers, json={**annotation, "points": [[2, 0.1], [0.5, 0.5]]}).status_code == 422
    assert client.post(f"/api/v1/meetings/{code}/annotations", headers=headers, json=annotation).status_code == 201
    assert client.delete(f"/api/v1/meetings/{code}/annotations", headers=host_headers(meeting)).status_code == 200
    assert client.get(f"/api/v1/meetings/{code}/annotations", headers=headers).json()["items"] == []

    assert client.put(f"/api/v1/meetings/{code}/annotations/settings", headers=host_headers(meeting), json={"enabled": False}).status_code == 200

    async def presenter_online(_room):
        return [SimpleNamespace(identity=guest["participant"]["identity"], tracks=[SimpleNamespace(source=3)])]

    monkeypatch.setattr("app.routers.collaboration.lk.list_participants", presenter_online)
    presenter_created = client.post(f"/api/v1/meetings/{code}/annotations", headers=headers, json=annotation)
    assert presenter_created.status_code == 201, presenter_created.text
    assert client.post(f"/api/v1/meetings/{code}/annotations", headers={"X-Participant-Token": host["token"]}, json=annotation).status_code == 403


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
    public = client.get(f"/api/v1/meetings/{meeting['meeting_code']}")
    assert public.json()["recording_active"] is True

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

    public = client.get(f"/api/v1/meetings/{meeting['meeting_code']}")
    assert public.json()["recording_active"] is False

    detail = client.get(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting))
    assert detail.status_code == 200
    assert detail.json()["download_url"].startswith("https://storage.local/")
    assert detail.json()["duration_sec"] == 90

    listed = client.get("/api/v1/recordings", headers=staff_headers, params={"meeting_code": meeting["meeting_code"]})
    assert listed.status_code == 200
    assert any(item["id"] == recording_id for item in listed.json()["items"])

    removed = client.delete(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting))
    assert removed.status_code == 204
    assert client.get(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting)).status_code == 404
    listed_after_delete = client.get("/api/v1/recordings", headers=staff_headers)
    assert all(item["id"] != recording_id for item in listed_after_delete.json()["items"])
    with SessionLocal() as db:
        deleted = db.get(Recording, recording_id)
        assert deleted.status == "deleted"
        assert deleted.deleted_at is not None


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


def test_usage_rejects_reversed_date_range(client, staff_headers):
    response = client.get("/api/v1/usage", headers=staff_headers, params={"from": "2026-02-02", "to": "2026-02-01"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_date_range"


def test_security_headers_are_present(client):
    response = client.get("/api/v1/health")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "SAMEORIGIN"
    assert "camera=(self)" in response.headers["permissions-policy"]


def test_deleted_recording_is_purged_after_retention(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    started = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/recordings",
        headers=host_headers(meeting),
        json={"layout": "grid"},
    )
    recording_id = started.json()["id"]
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.status = "completed"
        db.commit()

    removed = client.delete(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting))
    assert removed.status_code == 204
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.deleted_at = utcnow() - timedelta(days=91)
        db.commit()

    def fail_delete(_key):
        raise OSError("storage offline")

    monkeypatch.setattr("app.maintenance.storage.delete_object", fail_delete)
    assert purge_deleted_recordings() == 0
    with SessionLocal() as db:
        assert db.get(Recording, recording_id) is not None

    deleted_keys = []
    monkeypatch.setattr("app.maintenance.storage.delete_object", lambda key: deleted_keys.append(key))
    assert purge_deleted_recordings() == 1
    assert len(deleted_keys) == 1
    assert deleted_keys[0].endswith(f"{recording_id}.mp4")
    with SessionLocal() as db:
        assert db.get(Recording, recording_id) is None


def test_system_settings_and_ai_test(client, staff_headers, monkeypatch):
    default = client.get("/api/v1/settings", headers=staff_headers)
    assert default.status_code == 200
    assert default.json()["ai_enabled"] is False
    assert default.json()["auto_transcription_enabled"] is True
    assert default.json()["auto_summary_enabled"] is True
    assert default.json()["camera_framerate"] == 24
    public_media = client.get("/api/v1/settings/media")
    assert public_media.status_code == 200
    assert public_media.json()["screen_bitrate"] == 4_000_000
    assert "smtp_password" not in public_media.json()

    missing_key = client.put(
        "/api/v1/settings",
        headers=staff_headers,
        json={
            "allowed_file_extensions": ["txt", "png"],
            "max_file_size_bytes": 1024 * 1024,
            "ai_base_url": "https://api.example.com/v1",
            "ai_model": "test-model",
            "ai_transcription_model": "whisper-1",
            "ai_enabled": True,
            "transcription_enabled": True,
            "summary_enabled": True,
        },
    )
    assert missing_key.status_code == 422

    payload = {
        "allowed_file_extensions": ["txt", "png"],
        "max_file_size_bytes": 1024 * 1024,
        "allowed_email_domains": ["hmvic.cn"],
        "ai_base_url": "https://api.example.com/v1",
        "api_key": "secret-ai-key",
        "ai_model": "test-model",
        "ai_transcription_model": "whisper-1",
        "ai_enabled": True,
        "transcription_enabled": True,
        "summary_enabled": True,
        "auto_transcription_enabled": False,
        "auto_summary_enabled": False,
        "camera_width": 1920,
        "camera_height": 1080,
        "camera_framerate": 30,
        "camera_bitrate": 2_500_000,
        "screen_width": 1920,
        "screen_height": 1080,
        "screen_framerate": 30,
        "screen_bitrate": 5_000_000,
        "smtp_host": "smtp.example.com",
        "smtp_port": 465,
        "smtp_security": "SSL",
        "smtp_username": "noreply@example.com",
        "smtp_password": "smtp-secret",
        "smtp_from_name": "MeetingRoom Test",
    }
    updated = client.put("/api/v1/settings", headers=staff_headers, json=payload)
    assert updated.status_code == 200, updated.text
    assert updated.json()["api_key_configured"] is True
    assert updated.json()["auto_transcription_enabled"] is False
    assert updated.json()["auto_summary_enabled"] is False
    assert "api_key" not in updated.json()
    assert updated.json()["camera_width"] == 1920
    assert updated.json()["allowed_email_domains"] == ["hmvic.cn"]
    assert updated.json()["screen_bitrate"] == 5_000_000
    assert updated.json()["smtp_configured"] is True
    assert "smtp_password" not in updated.json()
    invalid_media = client.put("/api/v1/settings", headers=staff_headers, json={**payload, "camera_width": 1280, "camera_height": 1080})
    assert invalid_media.status_code == 422

    monkeypatch.setattr("app.routers.settings.test_ai_connection", lambda settings: "连接成功")
    tested = client.post("/api/v1/settings/test-ai", headers=staff_headers)
    assert tested.status_code == 200
    assert tested.json()["ok"] is True

    sent = []
    monkeypatch.setattr("app.routers.settings.send_email", lambda settings, recipient, subject, content: sent.append((recipient, subject)))
    emailed = client.post("/api/v1/settings/test-email", headers=staff_headers, json={"recipient": "person@example.com"})
    assert emailed.status_code == 200, emailed.text
    assert sent == [("person@example.com", "MeetingRoom SMTP 测试邮件")]


def completed_recording_fixture(client, staff_headers, title="自动纪要会议", status="ended"):
    meeting = create_meeting_for(client, staff_headers, title)
    with SessionLocal() as db:
        current = db.get(Meeting, meeting["id"])
        current.status = status
        current.ended_at = utcnow() if status == "ended" else None
        recording = Recording(
            tenant_id=current.tenant_id,
            meeting_id=current.id,
            egress_id=f"EG_{secrets.token_hex(8)}",
            status="completed",
            object_key=f"default/{current.meeting_code}/recording.mp4",
            ended_at=utcnow(),
        )
        db.add(recording)
        settings = db.get(SystemSetting, current.tenant_id)
        if settings is None:
            settings = SystemSetting(tenant_id=current.tenant_id)
            db.add(settings)
        settings.ai_enabled = True
        settings.ai_api_key_enc = encrypt("test-key")
        settings.transcription_enabled = True
        settings.summary_enabled = True
        settings.auto_transcription_enabled = True
        settings.auto_summary_enabled = True
        db.commit()
        db.refresh(recording)
        return meeting, recording.id


def test_automatic_summary_requires_meeting_end_recording_and_switch(client, staff_headers, monkeypatch):
    meeting, recording_id = completed_recording_fixture(client, staff_headers, status="active")
    summaries = []
    monkeypatch.setattr("app.ai_service._summarize", lambda *_args: summaries.append(True) or ("## 会议概览\n- 自动总结", False))
    process_recording_ai(recording_id, automatic=True)
    with SessionLocal() as db:
        assert db.get(Recording, recording_id).ai_status == "idle"
        current = db.get(Meeting, meeting["id"])
        current.status = "ended"
        current.recording_enabled = False
        db.commit()
    process_recording_ai(recording_id, automatic=True)
    with SessionLocal() as db:
        assert db.get(Recording, recording_id).ai_status == "idle"
        current = db.get(Meeting, meeting["id"])
        current.recording_enabled = True
        settings = db.get(SystemSetting, current.tenant_id)
        settings.transcription_enabled = False
        settings.auto_transcription_enabled = False
        db.commit()
    process_recording_ai(recording_id, automatic=True)
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        assert recording.ai_status == "completed"
        assert recording.summary == "## 会议概览\n- 自动总结"
        assert "<h3>会议概览</h3>" in recording.summary_html
        assert recording.ai_metadata["automatic"] is True
        assert recording.ai_metadata["transcription"] is False
    assert len(summaries) == 1


def test_automatic_transcription_can_run_without_summary(client, staff_headers, monkeypatch):
    _meeting, recording_id = completed_recording_fixture(client, staff_headers)
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        settings = db.get(SystemSetting, recording.tenant_id)
        settings.auto_summary_enabled = False
        db.commit()
    monkeypatch.setattr("app.ai_service.storage.download_file", lambda *_args: None)
    monkeypatch.setattr("app.ai_service._extract_audio", lambda *_args: (["recording.mp3"], []))
    monkeypatch.setattr("app.ai_service._transcribe_media", lambda *_args: ("[00:00:00 - 00:00:02] 自动转录", [{"start": 0, "end": 2, "text": "自动转录"}]))
    monkeypatch.setattr("app.ai_service._summarize", lambda *_args: (_ for _ in ()).throw(AssertionError("不应生成总结")))
    process_recording_ai(recording_id, automatic=True)
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        assert recording.transcript == "[00:00:00 - 00:00:02] 自动转录"
        assert recording.summary is None
        assert recording.ai_status == "completed"
        assert recording.ai_metadata["summary"] is False


def test_failed_automatic_recording_is_not_retried_in_a_loop(client, staff_headers, monkeypatch):
    meeting, recording_id = completed_recording_fixture(client, staff_headers)
    attempts = []

    def fail_once(recording_id, force=False, automatic=False):
        attempts.append(recording_id)
        with SessionLocal() as db:
            recording = db.get(Recording, recording_id)
            recording.ai_status = "failed"
            recording.ai_error = "test failure"
            db.commit()

    monkeypatch.setattr("app.ai_service.process_recording_ai", fail_once)
    process_meeting_ai(meeting["id"])
    assert attempts == [recording_id]


def test_meeting_end_and_recording_ready_schedule_automatic_ai(client, staff_headers, monkeypatch):
    meeting, recording_id = completed_recording_fixture(client, staff_headers, status="active")
    scheduled = []
    monkeypatch.setattr("app.routers.meetings.schedule_meeting_ai", lambda meeting_id: scheduled.append(meeting_id))

    async def fake_end_room(_room):
        return None

    monkeypatch.setattr("app.routers.meetings.lk.end_room", fake_end_room)
    ended = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/end", headers=host_headers(meeting))
    assert ended.status_code == 200, ended.text
    assert scheduled == [meeting["id"]]

    webhook_calls = []
    monkeypatch.setattr("app.routers.webhooks.schedule_meeting_ai", lambda meeting_id: webhook_calls.append(meeting_id))
    monkeypatch.setattr("app.routers.webhooks.lk.egress_status_name", lambda _status: "EGRESS_COMPLETE")
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        event = SimpleNamespace(
            event="egress_ended",
            room=SimpleNamespace(name=meeting["room_name"]),
            egress_info=SimpleNamespace(egress_id=recording.egress_id, status=3, error="", file_results=[]),
        )
        _handle_livekit_event(db, event)
    assert webhook_calls == [meeting["id"]]


def test_minutes_html_is_safe_downloadable_and_listed(client, staff_headers):
    meeting, recording_id = completed_recording_fixture(client, staff_headers)
    pending = client.get("/api/v1/meetings", headers=staff_headers, params={"status": "ended"})
    pending_item = next(item for item in pending.json()["items"] if item["id"] == meeting["id"])
    assert pending_item["ai_summary_status"] == "queued"
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.ai_status = "processing"
        recording.ai_metadata = {"summary": True}
        db.commit()
    processing = client.get("/api/v1/meetings", headers=staff_headers, params={"status": "ended"})
    processing_item = next(item for item in processing.json()["items"] if item["id"] == meeting["id"])
    assert processing_item["ai_summary_status"] == "processing"
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.summary = "# 会议概览\n<script>alert('xss')</script>\n- **行动项**：下周发布"
        recording.summary_html = None
        recording.ai_status = "completed"
        recording.ai_stage = "completed"
        db.commit()
    response = client.get(f"/api/v1/recordings/{recording_id}/minutes", headers=staff_headers)
    assert response.status_code == 200, response.text
    assert "<h2>会议概览</h2>" in response.json()["summary_html"]
    assert "<script>" not in response.json()["summary_html"]
    assert "&lt;script&gt;" in response.json()["summary_html"]
    assert "<strong>行动项</strong>" in response.json()["summary_html"]

    document = client.get(f"/api/v1/recordings/{recording_id}/minutes/html", headers=staff_headers)
    assert document.status_code == 200, document.text
    assert document.headers["content-type"].startswith("text/html")
    assert "default-src 'none'" in document.headers["content-security-policy"]
    assert "<script>alert" not in document.text
    assert "AI 会议纪要" in document.text
    assert "max-width:1600px" in document.text
    assert "article{width:100%;padding:28px 0}" in document.text

    history = client.get("/api/v1/meetings", headers=staff_headers, params={"status": "ended"})
    item = next(item for item in history.json()["items"] if item["id"] == meeting["id"])
    assert item["ai_summary_status"] == "completed"
    assert item["ai_minutes_recording_id"] == recording_id
    assert client.get(f"/api/v1/recordings/{recording_id}/minutes").status_code == 401


def test_ai_transcript_and_summary_are_saved(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    started = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/recordings",
        headers=host_headers(meeting),
        json={"layout": "grid"},
    )
    recording_id = started.json()["id"]
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.status = "completed"
        settings = db.get(SystemSetting, recording.tenant_id)
        if settings is None:
            settings = SystemSetting(tenant_id=recording.tenant_id)
            db.add(settings)
        settings.ai_enabled = True
        settings.ai_api_key_enc = encrypt("test-key")
        db.commit()

    monkeypatch.setattr("app.ai_service.storage.download_file", lambda key, path: None)
    monkeypatch.setattr("app.ai_service._extract_audio", lambda *_args: (["recording.mp3"], []))
    monkeypatch.setattr("app.ai_service._transcribe_media", lambda *_args: ("[00:00:00 - 00:00:03] 会议转录内容", [{"start": 0, "end": 3, "text": "会议转录内容"}]))
    monkeypatch.setattr("app.ai_service._summarize", lambda *_args: ("会议摘要与行动项", False))
    process_recording_ai(recording_id)
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        assert recording.ai_status == "completed"
        assert recording.transcript == "[00:00:00 - 00:00:03] 会议转录内容"
        assert recording.transcript_segments == [{"start": 0, "end": 3, "text": "会议转录内容"}]
        assert recording.summary == "会议摘要与行动项"
        assert recording.summary_html == "<p>会议摘要与行动项</p>"
        assert recording.ai_stage == "completed"
        assert recording.ai_metadata["participant_count"] == 1


def test_audio_extraction_compresses_and_chunks_media(monkeypatch, tmp_path):
    commands = []

    def fake_ffmpeg(command, **_kwargs):
        commands.append(command)
        for index in range(2):
            (tmp_path / f"audio_{index:03d}.mp3").write_bytes(b"mp3")
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr("app.ai_service.subprocess.run", fake_ffmpeg)
    paths, warnings = _extract_audio("meeting.mp4", tmp_path)
    assert len(paths) == 2 and all(path.endswith(".mp3") for path in paths)
    assert warnings == []
    assert "-ac" in commands[0] and "1" in commands[0]
    assert "16000" in commands[0] and "480" in commands[0]


def test_transcription_requests_segments_from_compressed_audio(monkeypatch, tmp_path):
    media_path = tmp_path / "audio_000.mp3"
    media_path.write_bytes(b"compressed-audio")
    captured = {}

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, _url, **kwargs):
            captured.update(kwargs)
            return httpx.Response(200, json={"text": "你好", "segments": [{"start": 0.2, "end": 1.8, "text": " 你好 "}]}, headers={"content-type": "application/json"})

    monkeypatch.setattr("app.ai_service.httpx.Client", FakeClient)
    monkeypatch.setattr("app.ai_service._api_key", lambda _config: "secret")
    model = AIModel(tenant_id="tenant", name="转录", base_url="https://api.example.com/v1", model="whisper-1")
    result = _transcribe(model, str(media_path))
    assert captured["data"]["response_format"] == "verbose_json"
    assert captured["data"]["timestamp_granularities[]"] == "segment"
    assert captured["files"]["file"][0] == "audio_000.mp3"
    assert captured["files"]["file"][2] == "audio/mpeg"
    assert result["text"] == "你好"
    assert result["segments"] == [{"start": 0.2, "end": 1.8, "text": "你好"}]
    assert result["_request"]["status"] == 200


def test_legacy_custom_minimax_uses_native_stt_and_speaker_labels(monkeypatch, tmp_path):
    media_path = tmp_path / "audio_000.mp3"
    media_path.write_bytes(b"compressed-audio")
    captured = {}

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, url, **kwargs):
            captured["url"] = url
            captured.update(kwargs)
            return httpx.Response(200, json={"text": "开始录制", "segments": [{"start": 0.04, "end": 3.06, "speaker": "S1", "text": "开始录制"}]}, headers={"content-type": "application/json"})

    monkeypatch.setattr("app.ai_service.httpx.Client", FakeClient)
    monkeypatch.setattr("app.ai_service._api_key", lambda _config: "secret")
    model = AIModel(
        tenant_id="tenant",
        name="旧版 MiniMax 配置",
        provider="custom",
        base_url="https://api.minimax.cn/v1",
        model="MiniMax-M3.1-Flash",
        default_minutes=True,
        default_transcription=True,
        max_audio_seconds=1200,
    )
    result = _transcribe(model, str(media_path))
    assert captured["url"] == "https://api.minimax.cn/v1/speech_to_text"
    assert captured["data"] == {"model": "asr-1.0", "response_format": "verbose_json"}
    assert result["segments"][0]["speaker"] == "S1"
    assert max_audio_seconds(model) == 480


def test_transcription_error_contains_status_and_url(monkeypatch, tmp_path):
    media_path = tmp_path / "audio_000.mp3"
    media_path.write_bytes(b"compressed-audio")

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, _url, **_kwargs):
            return httpx.Response(404, text="404 page not found")

    monkeypatch.setattr("app.ai_service.httpx.Client", FakeClient)
    monkeypatch.setattr("app.ai_service._api_key", lambda _config: "secret")
    model = AIModel(tenant_id="tenant", name="转录", provider="openai", base_url="https://api.example.com/v1", model="gpt-4o-mini")
    with pytest.raises(RuntimeError) as error:
        _transcribe(model, str(media_path))
    assert "HTTP 404 https://api.example.com/v1/audio/transcriptions: 404 page not found" in str(error.value)


def test_transcription_connection_test_posts_silent_wav(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def post(self, url, **kwargs):
            captured["url"] = url
            captured.update(kwargs)
            return httpx.Response(200, json={"text": "", "segments": []}, headers={"content-type": "application/json"})

    monkeypatch.setattr("app.ai_service.httpx.Client", FakeClient)
    monkeypatch.setattr("app.ai_service._api_key", lambda _config: "secret")
    model = AIModel(tenant_id="tenant", name="MiniMax", provider="minimax", base_url="https://api.minimax.cn/v1", model="MiniMax-M3.1-Flash")
    detail, _data, _latency = check_model_connection(model, "transcription")
    assert captured["url"] == "https://api.minimax.cn/v1/speech_to_text"
    assert captured["data"]["model"] == "asr-1.0"
    assert captured["files"]["file"][0] == "silence.wav"
    assert captured["files"]["file"][2] in {"audio/wav", "audio/x-wav"}
    assert "HTTP 200" in detail and "/speech_to_text" in detail


def test_audio_extraction_falls_back_to_original_media(monkeypatch, tmp_path):
    monkeypatch.setattr("app.ai_service.subprocess.run", lambda *_args, **_kwargs: (_ for _ in ()).throw(FileNotFoundError("ffmpeg")))
    paths, warnings = _extract_audio("meeting.mp4", tmp_path)
    assert paths == ["meeting.mp4"]
    assert "原始录像" in warnings[0]


def test_vision_summary_falls_back_to_text(monkeypatch):
    calls = []

    def fake_chat(_config, messages):
        calls.append(messages)
        if len(calls) == 1:
            raise RuntimeError("vision unsupported")
        return {"choices": [{"message": {"content": "纯文字纪要"}}]}, 20

    monkeypatch.setattr("app.ai_service._chat", fake_chat)
    model = AIModel(tenant_id="tenant", name="测试模型", base_url="https://api.example.com/v1", model="test")
    screenshots = [{"name": "mark.jpg", "author": "张三", "created_at": "2026-01-01T00:00:00", "data_url": "data:image/jpeg;base64,AAAA"}]
    summary, vision_used = _summarize(model, "参会人：张三\n转录：讨论发布计划", screenshots=screenshots)
    assert summary == "纯文字纪要" and vision_used is False
    assert len(calls) == 2
    assert isinstance(calls[0][0]["content"], list)
    assert "会议演示与截图分析" in calls[0][0]["content"][0]["text"]
    assert calls[0][0]["content"][2]["image_url"]["detail"] == "high"
    assert calls[1][0]["content"].startswith("请根据以下会议资料")
    assert "不得根据参会名单猜测声音身份" in calls[1][0]["content"]


def test_meeting_ai_context_includes_people_chat_and_screenshots(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.post(f"/api/v1/meetings/{meeting['meeting_code']}/join", json={"password": meeting["password"], "display_name": "张三"})
    with SessionLocal() as db:
        tenant_id = db.get(Meeting, meeting["id"]).tenant_id
        recording = Recording(tenant_id=tenant_id, meeting_id=meeting["id"], egress_id="EG_AI_CONTEXT", status="completed", object_key="meeting.mp4")
        db.add(recording)
        db.flush()
        db.add(ChatMessage(tenant_id=tenant_id, meeting_id=meeting["id"], author_identity="person", author_name="张三", kind="text", content="下周发布"))
        db.add(ChatMessage(tenant_id=tenant_id, meeting_id=meeting["id"], author_identity="person", author_name="张三", kind="file", content="会议截图.jpg", file_key="chat/screenshot.jpg", file_name="会议截图.jpg", mime_type="image/jpeg"))
        db.commit()
        context, participant_count = _meeting_context(db, recording)
        screenshots = _meeting_screenshots(db, recording)
        assert participant_count == 1
        assert "张三" in context and "下周发布" in context
        assert "姓名只作为证据，不代表声音身份" in context
        assert len(screenshots) == 1 and screenshots[0].file_key == "chat/screenshot.jpg"


def test_summary_embeds_screenshots_without_vision_model(client, staff_headers, monkeypatch):
    meeting, recording_id = completed_recording_fixture(client, staff_headers)
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        recording.started_at = utcnow() - timedelta(minutes=5)
        recording.ended_at = utcnow()
        settings = db.get(SystemSetting, recording.tenant_id)
        settings.transcription_enabled = False
        settings.auto_transcription_enabled = False
        db.add(ChatMessage(
            tenant_id=recording.tenant_id,
            meeting_id=meeting["id"],
            author_identity="presenter",
            author_name="张三",
            kind="file",
            content="演示截图.jpg",
            file_key="chat/presentation.jpg",
            file_name="演示截图.jpg",
            mime_type="image/jpeg",
            created_at=utcnow() - timedelta(minutes=1),
        ))
        db.commit()

    data_url = "data:image/jpeg;base64," + base64.b64encode(b"compressed-presentation").decode("ascii")
    screenshots = [{"name": "演示截图.jpg", "author": "张三", "created_at": "2026-12-12T10:00:00", "data_url": data_url}]
    monkeypatch.setattr("app.ai_service._load_screenshots", lambda *_args: (screenshots, []))
    summarize_calls = []

    def fake_summarize(*args):
        summarize_calls.append(args)
        return "## 会议概览\n- 已结合文字资料总结", False

    monkeypatch.setattr("app.ai_service._summarize", fake_summarize)
    process_recording_ai(recording_id, automatic=True)
    assert summarize_calls[0][4] == []
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        assert recording.ai_status == "completed"
        assert recording.ai_metadata["screenshots_embedded"] == 1
        assert recording.ai_metadata["screenshots_used"] == 0
        assert "截图已嵌入纪要" in recording.ai_metadata["warnings"][0]
        assert 'class="screenshot-gallery"' in recording.summary_html
        assert data_url in recording.summary_html

    online = client.get(f"/api/v1/recordings/{recording_id}/minutes", headers=staff_headers)
    assert online.status_code == 200
    assert "会议演示与截图" in online.json()["summary_html"]
    document = client.get(f"/api/v1/recordings/{recording_id}/minutes/html", headers=staff_headers)
    assert document.status_code == 200
    assert "img-src data:" in document.headers["content-security-policy"]
    assert data_url in document.text


def test_screenshot_gallery_escapes_metadata_and_rejects_remote_images():
    gallery = screenshot_gallery_html([
        {"name": '<img src=x onerror="alert(1)">', "author": "<张三>", "created_at": "2026-12-12", "data_url": "data:image/png;base64,AAAA"},
        {"name": "远程图片", "author": "李四", "created_at": "2026-12-12", "data_url": "https://example.com/private.png"},
    ])
    assert gallery.count("<figure>") == 1
    assert "&lt;img src=x onerror=" in gallery
    assert "<张三>" not in gallery
    assert "https://example.com/private.png" not in gallery


def test_invalid_pagination_cursor_is_rejected(client, staff_headers):
    response = client.get("/api/v1/meetings", headers=staff_headers, params={"cursor": "not-valid"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_cursor"


def test_active_recording_cannot_be_deleted(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    started = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/recordings",
        headers=host_headers(meeting),
        json={"layout": "grid"},
    )
    recording_id = started.json()["id"]
    removed = client.delete(f"/api/v1/recordings/{recording_id}", headers=host_headers(meeting))
    assert removed.status_code == 409
    assert removed.json()["error"]["code"] == "recording_still_active"
    with SessionLocal() as db:
        assert db.get(Recording, recording_id) is not None


def test_empty_room_does_not_end_meeting(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "张三"},
    )
    with SessionLocal() as db:
        event = SimpleNamespace(event="room_finished", room=SimpleNamespace(name=meeting["room_name"]))
        _handle_livekit_event(db, event)
        current = db.get(Meeting, meeting["id"])
        assert current.status == "active"
        assert current.ended_at is None
        open_sessions = db.query(ParticipantSession).filter(
            ParticipantSession.meeting_id == meeting["id"], ParticipantSession.left_at.is_(None)
        )
        assert open_sessions.count() == 0

    rejoined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "再次加入"},
    )
    assert rejoined.status_code == 200


def test_health_does_not_expose_internal_errors(client, monkeypatch):
    async def fail_list_rooms():
        raise RuntimeError("internal-credential-detail")

    monkeypatch.setattr("app.routers.health.lk.list_rooms", fail_list_rooms)
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    livekit = next(check for check in response.json()["checks"] if check["name"] == "livekit")
    assert livekit["ok"] is False
    assert "internal-credential-detail" not in livekit["detail"]


def test_usage_counts_only_overlap_and_splits_midnight(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "跨天参会"},
    )
    with SessionLocal() as db:
        session = db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting["id"]).one()
        session.joined_at = datetime(2030, 1, 1, 23, 30)
        session.left_at = datetime(2030, 1, 2, 0, 30)
        db.commit()

    response = client.get(
        "/api/v1/usage", headers=staff_headers, params={"from": "2030-01-02", "to": "2030-01-02"}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["participant_minutes"] == 30
    assert payload["series"] == [{"date": "2030-01-02", "participant_minutes": 30, "recording_seconds": 0}]


def test_forwarded_ip_is_only_trusted_from_configured_proxy():
    direct = SimpleNamespace(client=SimpleNamespace(host="198.51.100.10"), headers={"x-forwarded-for": "203.0.113.9"})
    assert client_ip(direct) == "198.51.100.10"
    proxied = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), headers={"x-forwarded-for": "203.0.113.9, 127.0.0.1"})
    assert client_ip(proxied) == "203.0.113.9"


def test_operator_can_manage_meetings_but_not_advanced_settings(client, staff_headers):
    created = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "operator_one", "display_name": "会议管理员", "password": "operator-password", "role": "operator"},
    )
    assert created.status_code == 201
    operator_headers = login_headers(client, "operator_one", "operator-password")
    meeting = client.post(
        "/api/v1/meetings", headers=operator_headers, json={"title": "角色会议", "host_name": "会议管理员"}
    )
    assert meeting.status_code == 201
    assert client.get("/api/v1/tenant", headers=operator_headers).status_code == 200
    for path in ("/api/v1/users", "/api/v1/webhooks", "/api/v1/api-keys"):
        response = client.get(path, headers=operator_headers)
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "admin_required"


def test_logged_in_member_joins_without_password_and_uses_account_name(client, staff_headers):
    created = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "join_member", "display_name": "登录参会者", "password": "member-password", "role": "operator"},
    )
    assert created.status_code == 201
    member_headers = login_headers(client, "join_member", "member-password")
    meeting = client.post("/api/v1/meetings", headers=staff_headers, json={"title": "邀请登录成员", "host_name": "主持人", "participant_user_ids": [created.json()["id"]]}).json()

    rejected = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/join", json={"password": "", "display_name": "访客"})
    assert rejected.status_code == 403
    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        headers=member_headers,
        json={"password": "", "display_name": "登录参会者"},
    )
    assert joined.status_code == 200, joined.text
    assert joined.json()["participant"]["display_name"] == "登录参会者"
    assert joined.json()["participant"]["role"] == "participant"
    assert joined.json()["meeting_password"] == meeting["password"]
    assert joined.json()["host_token"] is None


def test_operator_cannot_manage_another_users_meeting(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers)
    created = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "other_operator", "display_name": "其他管理员", "password": "operator-password", "role": "operator"},
    )
    assert created.status_code == 201
    operator_headers = login_headers(client, "other_operator", "operator-password")
    code = meeting["meeting_code"]

    for method, path in (
        ("patch", f"/api/v1/meetings/{code}"),
        ("post", f"/api/v1/meetings/{code}/password/reset"),
        ("post", f"/api/v1/meetings/{code}/end"),
    ):
        response = getattr(client, method)(path, headers=operator_headers, json={"title": "越权修改"} if method == "patch" else None)
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "meeting_manage_forbidden"

    assert client.get(f"/api/v1/meetings/{code}/recordings", headers=operator_headers).status_code == 403
    assert client.get(f"/api/v1/meetings/{code}/activities", headers=operator_headers).status_code == 403
    updated = client.patch(f"/api/v1/meetings/{code}", headers=staff_headers, json={"title": "高级管理员修改"})
    assert updated.status_code == 200, updated.text
    assert updated.json()["title"] == "高级管理员修改"


def test_admin_user_management_and_last_admin_protection(client, staff_headers):
    users = client.get("/api/v1/users", headers=staff_headers)
    assert users.status_code == 200
    admin_id = next(item["id"] for item in users.json()["items"] if item["username"] == "admin")
    demoted = client.patch(f"/api/v1/users/{admin_id}", headers=staff_headers, json={"role": "operator"})
    assert demoted.status_code == 409
    assert demoted.json()["error"]["code"] == "cannot_demote_self"

    created = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "second_admin", "display_name": "第二管理员", "password": "second-password", "role": "admin"},
    )
    assert created.status_code == 201
    assert created.json()["role"] == "admin"
    duplicate = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "second_admin", "display_name": "重复用户", "password": "second-password", "role": "admin"},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "username_exists"


def test_login_captcha_is_required_and_single_use(client):
    fields = captcha_fields(client)
    fields["captcha_answer"] = "AAAAA" if fields["captcha_answer"] != "AAAAA" else "BBBBB"
    payload = {"username": "admin", "password": "test-admin-password", **fields}
    invalid = client.post("/api/v1/auth/login", json=payload)
    assert invalid.status_code == 400
    assert invalid.json()["error"]["code"] == "invalid_captcha"

    fields = captcha_fields(client)
    payload = {"username": "admin", "password": "test-admin-password", **fields}
    assert client.post("/api/v1/auth/login", json=payload).status_code == 200
    reused = client.post("/api/v1/auth/login", json=payload)
    assert reused.status_code == 400
    assert reused.json()["error"]["code"] == "invalid_captcha"


def test_logout_and_password_change_revoke_sessions(client, staff_headers):
    created = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "password_user", "display_name": "密码用户", "password": "initial-password", "role": "operator"},
    )
    assert created.status_code == 201
    token = login_headers(client, "password_user", "initial-password")["Authorization"].split(" ", 1)[1]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.post("/api/v1/auth/logout", headers=headers).status_code == 204
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401

    headers = login_headers(client, "password_user", "initial-password")
    changed = client.post(
        "/api/v1/auth/password", headers=headers, json={"current_password": "initial-password", "new_password": "changed-password"}
    )
    assert changed.status_code == 200
    assert changed.json()["must_change_password"] is False
    old_login = client.post("/api/v1/auth/login", json={"username": "password_user", "password": "initial-password", **captcha_fields(client)})
    assert old_login.status_code == 401
    assert client.post("/api/v1/auth/login", json={"username": "password_user", "password": "changed-password", **captcha_fields(client)}).status_code == 200


def test_meeting_credentials_are_random_and_unique(client, staff_headers):
    meetings = [create_meeting_for(client, staff_headers, title=f"随机会议 {index}") for index in range(12)]
    codes = {meeting["meeting_code"] for meeting in meetings}
    assert len(codes) == len(meetings)
    assert all(len(meeting["meeting_code"]) == 9 and meeting["meeting_code"].isdigit() for meeting in meetings)
    assert all(len(meeting["password"]) == 6 and meeting["password"].isdigit() for meeting in meetings)


def test_gzip_and_frontend_cache_headers(client):
    openapi = client.get("/api/openapi.json", headers={"Accept-Encoding": "gzip"})
    assert openapi.status_code == 200
    assert openapi.headers["content-encoding"] == "gzip"
    frontend = client.get("/")
    assert frontend.status_code == 200
    assert frontend.headers["cache-control"] == "no-cache"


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


def captcha_fields(client):
    response = client.get("/api/v1/auth/captcha")
    assert response.status_code == 200, response.text
    payload = response.json()
    answer = "".join(re.findall(r"<text[^>]*>([A-Z0-9])</text>", payload["svg"]))
    assert len(answer) == 5
    return {"captcha_id": payload["id"], "captcha_answer": answer}


def login_headers(client, username, password):
    response = client.post("/api/v1/auth/login", json={"username": username, "password": password, **captcha_fields(client)})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def test_user_email_and_phone(client, staff_headers):
    created = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={
            "username": "contact_user",
            "display_name": "联系方式用户",
            "email": "Person@Example.com",
            "phone": "+86 138-0013-8000",
            "password": "contact-password",
            "role": "operator",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["email"] == "person@example.com"
    assert created.json()["phone"] == "+8613800138000"
    user_id = created.json()["id"]

    updated = client.patch(
        f"/api/v1/users/{user_id}",
        headers=staff_headers,
        json={"email": "new@example.com", "phone": "139 0013 9000"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["email"] == "new@example.com"
    assert updated.json()["phone"] == "13900139000"
    users = client.get("/api/v1/users", headers=staff_headers).json()["items"]
    assert users[-1]["email"] == "new@example.com"

    assert client.patch(f"/api/v1/users/{user_id}", headers=staff_headers, json={"email": "not-an-email"}).status_code == 422
    assert client.patch(f"/api/v1/users/{user_id}", headers=staff_headers, json={"phone": "abc123"}).status_code == 422
    cleared = client.patch(f"/api/v1/users/{user_id}", headers=staff_headers, json={"email": "", "phone": ""})
    assert cleared.status_code == 200
    assert cleared.json()["email"] == ""
    assert cleared.json()["phone"] == ""


def test_email_code_login_creates_regular_user(client, monkeypatch):
    sent = []
    monkeypatch.setattr("app.routers.auth.send_email", lambda settings, recipient, subject, content: sent.append((recipient, content)))
    email = "new.user@hmvic.cn"
    requested = client.post("/api/v1/auth/email/code", json={"email": email})
    assert requested.status_code == 200, requested.text
    code = re.search(r"([0-9]{6})", sent[-1][1]).group(1)
    logged_in = client.post("/api/v1/auth/email/login", json={"email": email, "code": code})
    assert logged_in.status_code == 200, logged_in.text
    user = logged_in.json()["user"]
    assert user["email"] == email
    assert user["role"] == "operator"
    assert user["must_change_password"] is False

    assert client.post("/api/v1/auth/email/login", json={"email": email, "code": code}).status_code == 401
    assert client.post("/api/v1/auth/email/code", json={"email": "person@other.example"}).status_code == 403

    requested_again = client.post("/api/v1/auth/email/code", json={"email": email})
    assert requested_again.status_code == 200
    next_code = re.search(r"([0-9]{6})", sent[-1][1]).group(1)
    logged_in_again = client.post("/api/v1/auth/email/login", json={"email": email, "code": next_code})
    assert logged_in_again.status_code == 200
    assert logged_in_again.json()["user"]["id"] == user["id"]


def test_meeting_invitations_for_users_and_external_emails(client, staff_headers, monkeypatch):
    invited_user = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "invited_user", "display_name": "受邀用户", "email": "invited@hmvic.cn", "password": "invited-password", "role": "operator"},
    ).json()
    sent = []
    monkeypatch.setattr("app.routers.meetings.send_email", lambda settings, recipient, subject, content: sent.append((recipient, subject, content)))
    created = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={
            "title": "邮箱邀请会议",
            "host_name": "主持人",
            "participant_user_ids": [invited_user["id"]],
            "external_emails": ["guest@example.com"],
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["invited_count"] == 2
    assert {item[0] for item in sent} == {"invited@hmvic.cn", "guest@example.com"}
    assert all(created.json()["meeting_code"] in item[2] for item in sent)
    assert all(created.json()["password"] in item[2] for item in sent)
    assert all(item[2].startswith("系统管理员 邀请你参加 MeetingRoom 视频会议。") for item in sent)

    invalid = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={"title": "无效邀请", "host_name": "主持人", "external_emails": ["invalid-email"]},
    )
    assert invalid.status_code == 422


def test_active_meeting_email_invitations_require_login_and_include_inviter(client, staff_headers, monkeypatch):
    meeting = create_meeting_for(client, staff_headers)
    invited_user = client.post(
        "/api/v1/users",
        headers=staff_headers,
        json={"username": "room_invitee", "display_name": "会议受邀人", "email": "room.invitee@hmvic.cn", "password": "invited-password", "role": "operator"},
    ).json()
    sent = []
    monkeypatch.setattr("app.routers.meetings.send_email", lambda settings, recipient, subject, content: sent.append((recipient, subject, content)))
    payload = {"participant_user_ids": [invited_user["id"]], "external_emails": ["GUEST@example.com"]}

    assert client.post(f"/api/v1/meetings/{meeting['meeting_code']}/invitations", json=payload).status_code == 401
    response = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/invitations", headers=staff_headers, json=payload)
    assert response.status_code == 202, response.text
    assert response.json()["invited_count"] == 2
    assert {item[0] for item in sent} == {"room.invitee@hmvic.cn", "guest@example.com"}
    assert all(item[2].startswith("系统管理员 邀请你参加 MeetingRoom 视频会议。") for item in sent)
    assert all(meeting["password"] in item[2] for item in sent)

    duplicate = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/invitations", headers=staff_headers, json=payload)
    assert duplicate.status_code == 202
    assert duplicate.json()["invited_count"] == 0
    assert len(sent) == 2
    invalid = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/invitations", headers=staff_headers, json={"external_emails": ["invalid"]})
    assert invalid.status_code == 422


def test_meeting_schedule_and_weekly_recurrence(client, staff_headers):
    start = datetime(2027, 1, 4, 9, 0, tzinfo=timezone(timedelta(hours=8)))
    created = client.post("/api/v1/meetings", headers=staff_headers, json={
        "title": "每周项目例会",
        "host_name": "主持人",
        "scheduled_start_at": start.isoformat(),
        "scheduled_end_at": (start + timedelta(hours=1)).isoformat(),
        "recurrence": "weekly",
        "recurrence_until": "2027-01-25T23:59:00+08:00",
        "reminder_minutes": [15],
    })
    assert created.status_code == 201, created.text
    first = created.json()
    assert first["recurrence"] == "weekly"
    assert first["scheduled_end_at"] > first["scheduled_start_at"]
    with SessionLocal() as db:
        occurrences = db.query(Meeting).filter(Meeting.series_id == first["series_id"]).order_by(Meeting.scheduled_start_at).all()
        assert len(occurrences) == 4
        assert len({item.meeting_code for item in occurrences}) == 4
        assert all(item.status == "scheduled" for item in occurrences)
        assert all(item.scheduled_end_at is not None for item in occurrences)

    changed_start = start + timedelta(days=1)
    updated = client.patch(f"/api/v1/meetings/{first['meeting_code']}", headers=staff_headers, json={
        "scheduled_start_at": changed_start.isoformat(),
        "scheduled_end_at": (changed_start + timedelta(minutes=90)).isoformat(),
        "description": "调整后的单场日程",
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()["description"] == "调整后的单场日程"
    invalid = client.patch(f"/api/v1/meetings/{first['meeting_code']}", headers=staff_headers, json={
        "scheduled_start_at": changed_start.isoformat(),
        "scheduled_end_at": changed_start.isoformat(),
    })
    assert invalid.status_code == 422


def test_monthly_recurrence_preserves_month_end_rule(client, staff_headers):
    created = client.post("/api/v1/meetings", headers=staff_headers, json={
        "title": "月末经营会",
        "host_name": "主持人",
        "scheduled_start_at": "2027-01-31T10:00:00+08:00",
        "scheduled_end_at": "2027-01-31T11:00:00+08:00",
        "recurrence": "monthly",
        "recurrence_until": "2027-03-31T23:59:00+08:00",
    })
    assert created.status_code == 201, created.text
    with SessionLocal() as db:
        occurrences = db.query(Meeting).filter(Meeting.series_id == created.json()["series_id"]).order_by(Meeting.scheduled_start_at).all()
        assert len(occurrences) == 3
        assert occurrences[1].scheduled_start_at.day == 28
        assert occurrences[2].scheduled_start_at.day == 31


def test_email_and_desktop_reminders_are_delivered_and_acknowledged(client, staff_headers, monkeypatch):
    invited = client.post("/api/v1/users", headers=staff_headers, json={
        "username": "reminder_user",
        "display_name": "提醒用户",
        "email": "reminder@hmvic.cn",
        "password": "reminder-password",
        "role": "operator",
    }).json()
    start = datetime.now(timezone.utc) + timedelta(minutes=10)
    sent = []
    monkeypatch.setattr("app.reminder_service.send_email", lambda settings, recipient, subject, content: sent.append((recipient, subject, content)))
    created = client.post("/api/v1/meetings", headers=staff_headers, json={
        "title": "提醒测试会议",
        "host_name": "主持人",
        "participant_user_ids": [invited["id"]],
        "scheduled_start_at": start.isoformat(),
        "scheduled_end_at": (start + timedelta(hours=1)).isoformat(),
        "reminder_minutes": [5],
        "email_reminder": True,
        "desktop_reminder": True,
    })
    assert created.status_code == 201, created.text
    with SessionLocal() as db:
        db.query(MeetingReminder).filter(MeetingReminder.meeting_id == created.json()["id"]).update({"remind_at": utcnow() - timedelta(minutes=1)})
        db.commit()
    import asyncio
    asyncio.run(process_due_reminders())
    assert any(item[0] == "reminder@hmvic.cn" and created.json()["meeting_code"] in item[2] for item in sent)

    headers = login_headers(client, "reminder_user", "reminder-password")
    reminders = client.get("/api/v1/reminders", headers=headers)
    assert reminders.status_code == 200, reminders.text
    item = next(item for item in reminders.json()["items"] if item["meeting_code"] == created.json()["meeting_code"])
    assert client.post(f"/api/v1/reminders/{item['id']}/ack", headers=headers).status_code == 204
    remaining = client.get("/api/v1/reminders", headers=headers).json()["items"]
    assert all(row["id"] != item["id"] for row in remaining)


def test_audit_logs_filters_permissions_and_csv_export(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers, "审计目标会议")
    logs = client.get("/api/v1/audit/logs", headers=staff_headers, params={"action": "meetings", "limit": 100})
    assert logs.status_code == 200, logs.text
    match = next(item for item in logs.json()["items"] if item["action"] == "POST /api/v1/meetings" and item["detail"]["status_code"] == 201)
    assert match["actor_name"] == "系统管理员"
    assert "password" not in str(match["detail"]).lower()

    exported = client.get("/api/v1/audit/export", headers=staff_headers, params={"action": "meetings"})
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    assert "POST /api/v1/meetings" in exported.content.decode("utf-8-sig")
    assert meeting["password"] not in exported.content.decode("utf-8-sig")

    created = client.post("/api/v1/users", headers=staff_headers, json={"username": "audit_reader", "display_name": "普通用户", "password": "audit-password", "role": "operator"})
    assert created.status_code == 201
    operator_headers = login_headers(client, "audit_reader", "audit-password")
    assert client.get("/api/v1/audit/logs", headers=operator_headers).status_code == 403


def test_model_discovery_uses_openai_models_endpoint(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def get(self, url, **kwargs):
            captured["url"] = url
            captured.update(kwargs)
            return httpx.Response(200, json={"data": [{"id": "gpt-4o-mini"}, {"id": "whisper-1"}, {"id": "gpt-4o-mini"}, "text-model"]})

    monkeypatch.setattr("app.ai_service.httpx.Client", FakeClient)
    config = AIModel(tenant_id="tenant", name="测试", base_url="https://api.example.com/v1/", api_key_enc=encrypt("secret"), model="")
    items = discover_models(config)
    assert captured["url"] == "https://api.example.com/v1/models"
    assert captured["headers"]["Authorization"] == "Bearer secret"
    assert items == ["gpt-4o-mini", "text-model", "whisper-1"]


def test_unsaved_model_discovery_and_connection_test(client, staff_headers, monkeypatch):
    created = client.post("/api/v1/ai/models", headers=staff_headers, json={
        "name": "已有模型", "base_url": "https://api.example.com/v1", "api_key": "saved-secret", "model": "saved-model",
    })
    assert created.status_code == 201
    discovered_for = []
    monkeypatch.setattr("app.routers.ai.discover_models", lambda config: discovered_for.append(config) or ["model-a", "model-b"])
    discovered = client.post("/api/v1/ai/models/discover", headers=staff_headers, json={"base_url": "https://api.example.com/v1", "api_key": "draft-secret"})
    assert discovered.status_code == 200, discovered.text
    assert discovered.json()["items"] == ["model-a", "model-b"]
    assert discovered_for[0].model == "connection-test"

    tested_for = []
    monkeypatch.setattr("app.routers.ai.test_model_connection", lambda config, purpose="chat": tested_for.append((config, purpose)) or ("连接成功", {}, 10))
    draft = client.post("/api/v1/ai/models/test", headers=staff_headers, json={"base_url": "https://api.example.com/v1", "api_key": "draft-secret", "model": "model-a"})
    assert draft.status_code == 200, draft.text
    existing = client.post("/api/v1/ai/models/test", headers=staff_headers, json={"base_url": "https://api.example.com/v1", "model": "model-b", "model_id": created.json()["id"]})
    assert existing.status_code == 200, existing.text
    with SessionLocal() as db:
        saved = db.get(AIModel, created.json()["id"])
        assert tested_for[1][0].api_key_enc == saved.api_key_enc
        assert tested_for[1][1] == "chat"
    assert client.post("/api/v1/ai/models/test", headers=staff_headers, json={"base_url": "https://api.example.com/v1", "api_key": "draft-secret"}).status_code == 422


def test_transcription_capability_validation_and_unsaved_test(client, staff_headers, monkeypatch):
    rejected = client.post("/api/v1/ai/models", headers=staff_headers, json={
        "name": "不支持转录",
        "provider": "deepseek",
        "base_url": "https://api.deepseek.com/v1",
        "api_key": "secret",
        "model": "deepseek-chat",
        "default_transcription": True,
    })
    assert rejected.status_code == 422
    assert rejected.json()["error"]["code"] == "ai_provider_no_stt"

    tested = []
    monkeypatch.setattr("app.routers.ai.test_model_connection", lambda config, purpose: tested.append((config, purpose)) or ("转录连接成功", {}, 25))
    response = client.post("/api/v1/ai/models/test", headers=staff_headers, json={
        "provider": "minimax",
        "base_url": "https://api.minimax.cn/v1",
        "api_key": "secret",
        "model": "MiniMax-M3.1-Flash",
        "purpose": "transcription",
    })
    assert response.status_code == 200, response.text
    assert tested[0][0].stt_model == ""
    assert tested[0][0].supports_transcription is True
    assert tested[0][1] == "transcription"
    missing_stt_model = client.post("/api/v1/ai/models/test", headers=staff_headers, json={
        "provider": "custom",
        "base_url": "https://api.example.com/v1",
        "api_key": "secret",
        "model": "chat-model",
        "purpose": "transcription",
    })
    assert missing_stt_model.status_code == 422
    assert missing_stt_model.json()["error"]["code"] == "ai_stt_model_required"


def test_saved_transcription_test_does_not_change_default_usage(client, staff_headers, monkeypatch):
    created = client.post("/api/v1/ai/models", headers=staff_headers, json={
        "name": "OpenAI",
        "provider": "openai",
        "base_url": "https://api.example.com/v1",
        "api_key": "secret",
        "model": "gpt-4o-mini",
        "stt_model": "whisper-1",
        "supports_transcription": True,
    })
    assert created.status_code == 201, created.text
    model_id = created.json()["id"]
    monkeypatch.setattr("app.routers.ai.test_model_connection", lambda model, purpose: ("转录连接成功", {}, 30))
    tested = client.post(f"/api/v1/ai/models/{model_id}/test", headers=staff_headers, params={"purpose": "transcription"})
    assert tested.status_code == 200, tested.text
    with SessionLocal() as db:
        assert db.get(AIModel, model_id).default_transcription is False
        usage = db.query(AIUsage).filter(AIUsage.model_id == model_id).one()
        assert usage.purpose == "test_transcription"
        assert usage.model_name == "whisper-1"


def test_multiple_ai_models_defaults_and_usage(client, staff_headers, monkeypatch):
    first = client.post("/api/v1/ai/models", headers=staff_headers, json={
        "name": "纪要主模型",
        "provider": "openai",
        "base_url": "https://api.example.com/v1",
        "api_key": "model-secret-one",
        "model": "minutes-model",
        "default_minutes": True,
        "default_assistant": True,
    })
    assert first.status_code == 201, first.text
    second = client.post("/api/v1/ai/models", headers=staff_headers, json={
        "name": "备用模型",
        "provider": "custom",
        "base_url": "https://backup.example.com/v1",
        "api_key": "model-secret-two",
        "model": "backup-model",
        "stt_model": "whisper-1",
        "supports_transcription": True,
        "default_minutes": True,
        "default_transcription": True,
    })
    assert second.status_code == 201, second.text
    models = client.get("/api/v1/ai/models", headers=staff_headers).json()["items"]
    default_minutes = [item for item in models if item["default_minutes"]]
    assert len(default_minutes) == 1 and default_minutes[0]["id"] == second.json()["id"]
    assert all("api_key" not in item and "api_key_enc" not in item for item in models)
    assert next(item for item in models if item["id"] == second.json()["id"])["default_transcription"] is True

    monkeypatch.setattr("app.routers.ai.test_model_connection", lambda model, purpose="chat": ("连接成功", {"usage": {"prompt_tokens": 8, "completion_tokens": 3, "total_tokens": 11}}, 125))
    tested = client.post(f"/api/v1/ai/models/{second.json()['id']}/test", headers=staff_headers)
    assert tested.status_code == 200, tested.text
    today = utcnow().date().isoformat()
    usage = client.get("/api/v1/ai/usage", headers=staff_headers, params={"from": today, "to": today})
    assert usage.status_code == 200, usage.text
    recent = next(item for item in usage.json()["recent"] if item["model_name"] == "backup-model")
    assert recent["total_tokens"] == 11 and recent["latency_ms"] == 125
    assert client.delete(f"/api/v1/ai/models/{second.json()['id']}", headers=staff_headers).status_code == 409
    disabled = client.patch(f"/api/v1/ai/models/{second.json()['id']}", headers=staff_headers, json={"enabled": False})
    assert disabled.status_code == 200
    assert disabled.json()["default_minutes"] is False
    assert disabled.json()["default_transcription"] is False


def test_user_can_edit_own_profile_but_not_roles(client, staff_headers):
    updated = client.patch("/api/v1/auth/profile", headers=staff_headers, json={
        "display_name": "管理员新姓名",
        "email": "Admin.Profile@Example.com",
        "phone": "+86 138-0013-8000",
        "role": "operator",
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()["display_name"] == "管理员新姓名"
    assert updated.json()["email"] == "admin.profile@example.com"
    assert updated.json()["phone"] == "+8613800138000"
    assert updated.json()["role"] == "admin"
    current = client.get("/api/v1/auth/me", headers=staff_headers)
    assert current.json()["display_name"] == "管理员新姓名"
    assert client.patch("/api/v1/auth/profile", headers=staff_headers, json={"display_name": "管理员", "email": "invalid", "phone": ""}).status_code == 422


def test_user_avatar_upload_public_read_delete_and_meeting_metadata(client, staff_headers):
    content = b"cropped-png-avatar"
    payload = {"content_base64": "data:image/png;base64," + base64.b64encode(content).decode("ascii")}
    assert client.put("/api/v1/auth/avatar", json=payload).status_code == 401
    updated = client.put("/api/v1/auth/avatar", headers=staff_headers, json=payload)
    assert updated.status_code == 200, updated.text
    avatar_url = updated.json()["avatar_url"]
    assert f"/api/v1/users/{updated.json()['id']}/avatar?v=1" in avatar_url
    public = client.get(avatar_url)
    assert public.status_code == 200
    assert public.content == content
    assert public.headers["content-type"].startswith("image/png")

    meeting = create_meeting_for(client, staff_headers)
    joined = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        headers=staff_headers,
        json={"password": meeting["password"], "display_name": "系统管理员"},
    )
    assert joined.status_code == 200, joined.text
    claims = jwt.decode(joined.json()["token"], options={"verify_signature": False})
    assert json.loads(claims["metadata"])["avatar_url"] == avatar_url

    removed = client.delete("/api/v1/auth/avatar", headers=staff_headers)
    assert removed.status_code == 200
    assert removed.json()["avatar_url"] == ""
    assert client.get(avatar_url).status_code == 404
    invalid = client.put("/api/v1/auth/avatar", headers=staff_headers, json={"content_base64": "data:image/svg+xml;base64,PHN2Zz4="})
    assert invalid.status_code == 422


def test_branding_name_logo_upload_and_public_read(client, staff_headers):
    default = client.get("/api/v1/settings/branding")
    assert default.status_code == 200
    assert default.json()["name"] == "MeetingRoom"
    updated = client.put("/api/v1/settings/branding", headers=staff_headers, json={"name": "HMVIC Meet"})
    assert updated.status_code == 200, updated.text
    assert updated.json()["name"] == "HMVIC Meet"

    assert client.post("/api/v1/settings/branding/logo", headers=staff_headers, json={"mime_type": "image/png", "content_base64": "QUJD"}).status_code == 422
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
    uploaded = client.post("/api/v1/settings/branding/logo", headers=staff_headers, json={"mime_type": "image/png", "content_base64": base64.b64encode(png).decode()})
    assert uploaded.status_code == 200, uploaded.text
    assert uploaded.json()["version"] > 0
    logo = client.get(uploaded.json()["logo_url"])
    assert logo.status_code == 200
    assert logo.headers["content-type"] == "image/png"
    assert logo.content == png


def test_empty_active_meeting_closes_after_configured_timeout(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers, "空会议自动关闭")
    joined = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/join", json={"password": meeting["password"], "display_name": "参会者"})
    identity = joined.json()["participant"]["identity"]
    event = SimpleNamespace(event="participant_left", room=SimpleNamespace(name=meeting["room_name"]), participant=SimpleNamespace(identity=identity, name="参会者", attributes={"role": "participant"}))
    with SessionLocal() as db:
        _handle_livekit_event(db, event)
        current = db.get(Meeting, meeting["id"])
        assert current.empty_since is not None
        current.empty_since = utcnow() - timedelta(minutes=16)
        db.commit()

    import asyncio
    assert asyncio.run(close_empty_meetings()) == 1
    with SessionLocal() as db:
        assert db.get(Meeting, meeting["id"]).status == "ended"

    recent = create_meeting_for(client, staff_headers, "暂不关闭")
    client.post(f"/api/v1/meetings/{recent['meeting_code']}/join", json={"password": recent["password"], "display_name": "参会者"})
    with SessionLocal() as db:
        current = db.get(Meeting, recent["id"])
        current.empty_since = utcnow()
        db.commit()
    assert asyncio.run(close_empty_meetings()) == 0
    with SessionLocal() as db:
        assert db.get(Meeting, recent["id"]).status == "active"


def test_rejoin_restores_vote_and_checkin_state_with_stable_client_id(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers, "重复入会协作状态")
    code = meeting["meeting_code"]
    poll = client.post(f"/api/v1/meetings/{code}/polls", headers=host_headers(meeting), json={"question": "继续当前方案？", "options": ["继续", "调整"]})
    poll_id = poll.json()["id"]
    checkin = client.post(f"/api/v1/meetings/{code}/checkin", headers=host_headers(meeting), json={"duration_seconds": 120})
    checkin_id = checkin.json()["id"]
    client_id = "browser-stable-1234567890"

    first = client.post(f"/api/v1/meetings/{code}/join", json={"password": meeting["password"], "display_name": "重复入会成员", "client_id": client_id})
    assert first.status_code == 200, first.text
    first_token = first.json()["token"]
    assert client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/votes", headers={"X-Participant-Token": first_token}, json={"option_index": 0}).status_code == 201
    assert client.post(f"/api/v1/meetings/{code}/checkin/{checkin_id}", headers={"X-Participant-Token": first_token}).status_code == 201

    second = client.post(f"/api/v1/meetings/{code}/join", json={"password": meeting["password"], "display_name": "重复入会成员", "client_id": client_id})
    assert second.status_code == 200, second.text
    assert second.json()["participant"]["identity"] != first.json()["participant"]["identity"]
    second_token = second.json()["token"]
    state = client.get(f"/api/v1/meetings/{code}/collaboration", headers={"X-Participant-Token": second_token})
    assert state.status_code == 200, state.text
    assert state.json()["active_poll"]["user_vote"] == 0
    assert state.json()["active_checkin"]["responded"] is True
    assert client.post(f"/api/v1/meetings/{code}/polls/{poll_id}/votes", headers={"X-Participant-Token": second_token}, json={"option_index": 1}).status_code == 409
    assert client.post(f"/api/v1/meetings/{code}/checkin/{checkin_id}", headers={"X-Participant-Token": second_token}).status_code == 409


def test_login_alone_does_not_bypass_other_meeting_password(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers, "密码隔离会议")
    created = client.post("/api/v1/users", headers=staff_headers, json={"username": "privacy_admin", "display_name": "隐私管理员", "password": "privacy-password", "role": "admin"})
    assert created.status_code == 201
    admin_headers = login_headers(client, "privacy_admin", "privacy-password")
    rejected = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/join", headers=admin_headers, json={"password": "", "display_name": "未受邀管理员"})
    assert rejected.status_code == 403
    assert rejected.json()["error"]["code"] == "invalid_password"
    accepted = client.post(f"/api/v1/meetings/{meeting['meeting_code']}/join", headers=admin_headers, json={"password": meeting["password"], "display_name": "凭密码入会"})
    assert accepted.status_code == 200, accepted.text


def test_history_lists_every_participant_once_including_departed_guests(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers, "历史参会名单")
    host = client.post(
        f"/api/v1/meetings/{meeting['meeting_code']}/join",
        json={"password": meeting["password"], "display_name": "主持人", "host_token": meeting["host_token"]},
    )
    assert host.status_code == 200, host.text
    for name in ("访客甲", "访客甲", "访客乙"):
        joined = client.post(
            f"/api/v1/meetings/{meeting['meeting_code']}/join",
            json={"password": meeting["password"], "display_name": name},
        )
        assert joined.status_code == 200, joined.text
    with SessionLocal() as db:
        departed = db.query(ParticipantSession).filter(
            ParticipantSession.meeting_id == meeting["id"], ParticipantSession.display_name == "访客甲"
        ).first()
        departed.left_at = utcnow()
        db.commit()
    assert client.post(f"/api/v1/meetings/{meeting['meeting_code']}/end", headers=staff_headers).status_code == 200

    history = client.get("/api/v1/meetings", headers=staff_headers, params={"status": "ended", "limit": 100})
    entry = next(item for item in history.json()["items"] if item["meeting_code"] == meeting["meeting_code"])
    assert entry["participant_names"] == ["主持人", "访客甲", "访客乙"]


def test_history_and_details_require_invitation_or_participation_even_for_admin(client, staff_headers):
    meeting = create_meeting_for(client, staff_headers, "历史隐私会议")
    other_admin = client.post("/api/v1/users", headers=staff_headers, json={"username": "history_admin", "display_name": "其他管理员", "password": "history-password", "role": "admin"}).json()
    invited_user = client.post("/api/v1/users", headers=staff_headers, json={"username": "history_guest", "display_name": "受邀用户", "password": "guest-password", "role": "operator"}).json()
    other_headers = login_headers(client, "history_admin", "history-password")
    invited_headers = login_headers(client, "history_guest", "guest-password")
    invited_meeting = client.post("/api/v1/meetings", headers=staff_headers, json={"title": "受邀历史会议", "host_name": "主持人", "participant_user_ids": [invited_user["id"]]}).json()
    for code in (meeting["meeting_code"], invited_meeting["meeting_code"]):
        assert client.post(f"/api/v1/meetings/{code}/join", json={"password": next(item["password"] for item in (meeting, invited_meeting) if item["meeting_code"] == code), "display_name": "创建者", "host_token": next(item["host_token"] for item in (meeting, invited_meeting) if item["meeting_code"] == code)}).status_code == 200
        assert client.post(f"/api/v1/meetings/{code}/end", headers=staff_headers).status_code == 200

    active_meeting = create_meeting_for(client, staff_headers, "未受邀密码校验")
    assert client.post(f"/api/v1/meetings/{active_meeting['meeting_code']}/join", headers=invited_headers, json={"password": "", "display_name": "未受邀用户"}).status_code == 403
    basic = client.get(f"/api/v1/meetings/{meeting['meeting_code']}", headers=other_headers)
    assert basic.status_code == 200
    assert basic.json()["can_view_details"] is False
    for path in (f"/api/v1/meetings/{meeting['meeting_code']}/activities", f"/api/v1/meetings/{meeting['meeting_code']}/recordings"):
        assert client.get(path, headers=other_headers).status_code == 403
        assert client.get(path, headers=invited_headers).status_code == 403

    owner_history = client.get("/api/v1/meetings", headers=staff_headers, params={"status": "ended", "limit": 100}).json()["items"]
    other_history = client.get("/api/v1/meetings", headers=other_headers, params={"status": "ended", "limit": 100}).json()["items"]
    invited_history = client.get("/api/v1/meetings", headers=invited_headers, params={"status": "ended", "limit": 100}).json()["items"]
    owner_entry = next(item for item in owner_history if item["meeting_code"] == meeting["meeting_code"])
    assert owner_entry["participant_names"] == ["创建者"]
    admin_entry = next(item for item in other_history if item["meeting_code"] == meeting["meeting_code"])
    assert admin_entry["can_view_details"] is False
    assert admin_entry["participant_names"] == []
    assert all(item["meeting_code"] != meeting["meeting_code"] for item in invited_history)
    assert any(item["meeting_code"] == invited_meeting["meeting_code"] for item in invited_history)
    assert client.get(f"/api/v1/meetings/{invited_meeting['meeting_code']}/activities", headers=invited_headers).status_code == 200
