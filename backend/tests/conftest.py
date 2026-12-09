import base64
import os
import sys
import tempfile
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

_TMP_DB = Path(tempfile.mkdtemp(prefix="meetingroom-tests-")) / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP_DB.as_posix()}"
os.environ["ACCESS_CODE"] = "test-access-code"
os.environ["APP_SECRET_KEY"] = base64.urlsafe_b64encode(os.urandom(32)).decode()
os.environ["LIVEKIT_API_KEY"] = "API_TEST_KEY"
os.environ["LIVEKIT_API_SECRET"] = "test-secret-test-secret-test-secret"
os.environ["WEB_BASE_URL"] = "http://localhost:5173"

from fastapi.testclient import TestClient  # noqa: E402

from app import lk, storage  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture()
def client(monkeypatch):
    async def fake_ensure_room(*_args, **_kwargs):
        return None

    async def fake_count_participants(_room_name):
        return 0

    async def fake_list_participants(_room_name):
        return []

    async def fake_end_room(_room_name):
        return None

    async def fake_list_egress(**_kwargs):
        return []

    async def fake_start_composite(room_name, layout, object_key):
        return type("Info", (), {"egress_id": f"EG_{object_key[-8:]}"})()

    async def fake_stop_recording(_egress_id):
        return None

    async def fake_list_rooms():
        return []

    monkeypatch.setattr(lk, "ensure_room", fake_ensure_room)
    monkeypatch.setattr(lk, "count_participants", fake_count_participants)
    monkeypatch.setattr(lk, "list_participants", fake_list_participants)
    monkeypatch.setattr(lk, "end_room", fake_end_room)
    monkeypatch.setattr(lk, "list_egress", fake_list_egress)
    monkeypatch.setattr(lk, "start_composite_recording", fake_start_composite)
    monkeypatch.setattr(lk, "stop_recording", fake_stop_recording)
    monkeypatch.setattr(lk, "list_rooms", fake_list_rooms)
    monkeypatch.setattr(storage, "ensure_bucket", lambda: None)
    monkeypatch.setattr(storage, "bucket_exists", lambda: True)
    monkeypatch.setattr(storage, "presign_download", lambda key, ttl: f"https://storage.local/{key}?ttl={ttl}")

    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def staff_headers():
    return {"X-Access-Code": "test-access-code"}


def create_meeting(client, staff_headers, title="测试会议"):
    response = client.post(
        "/api/v1/meetings",
        headers=staff_headers,
        json={"title": title, "host_name": "主持人", "max_participants": 10},
    )
    assert response.status_code == 201, response.text
    return response.json()
