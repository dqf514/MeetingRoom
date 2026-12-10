import asyncio
import logging
import os
import tempfile

import httpx

from . import storage
from .db import SessionLocal
from .errors import AppError
from .models import Recording, SystemSetting
from .security import decrypt
from .settings_service import get_system_settings

logger = logging.getLogger("meetingroom")
AI_TASKS: set[asyncio.Task] = set()


def _api_key(settings: SystemSetting) -> str:
    if not settings.ai_api_key_enc:
        raise AppError("ai_not_configured", "请先配置 AI API Key", 422)
    return decrypt(settings.ai_api_key_enc)


def _headers(settings: SystemSetting) -> dict[str, str]:
    return {"Authorization": f"Bearer {_api_key(settings)}"}


def _url(settings: SystemSetting, path: str) -> str:
    base = settings.ai_base_url.strip().rstrip("/")
    if not base.startswith(("http://", "https://")):
        raise AppError("invalid_ai_url", "AI 接口地址必须以 http:// 或 https:// 开头", 422)
    return f"{base}/{path.lstrip('/')}"


def _response_detail(response: httpx.Response) -> str:
    try:
        data = response.json()
        if isinstance(data, dict) and isinstance(data.get("error"), dict):
            return str(data["error"].get("message", response.text))[:500]
    except ValueError:
        pass
    return response.text[:500] or f"HTTP {response.status_code}"


def test_ai_connection(settings: SystemSetting) -> str:
    try:
        with httpx.Client(timeout=httpx.Timeout(25.0, connect=8.0)) as client:
            response = client.post(
                _url(settings, "chat/completions"),
                headers=_headers(settings),
                json={"model": settings.ai_model, "messages": [{"role": "user", "content": "Reply with OK only."}], "max_tokens": 8},
            )
        if response.is_error:
            raise AppError("ai_test_failed", _response_detail(response), 502)
        data = response.json()
        content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        return f"连接成功，模型 {settings.ai_model} 返回：{str(content)[:80]}"
    except AppError:
        raise
    except Exception as exc:
        raise AppError("ai_test_failed", f"无法连接 AI 服务：{str(exc)[:300]}", 502) from exc


def _transcribe(settings: SystemSetting, path: str) -> str:
    with open(path, "rb") as media, httpx.Client(timeout=httpx.Timeout(180.0, connect=10.0)) as client:
        response = client.post(
            _url(settings, "audio/transcriptions"),
            headers=_headers(settings),
            data={"model": settings.ai_transcription_model, "response_format": "text"},
            files={"file": (os.path.basename(path), media, "video/mp4")},
        )
    if response.is_error:
        raise RuntimeError(_response_detail(response))
    content_type = response.headers.get("content-type", "")
    if "json" in content_type:
        return str(response.json().get("text", "")).strip()
    return response.text.strip()


def _summarize(settings: SystemSetting, transcript: str) -> str:
    prompt = (
        "请根据以下会议语音转录生成简洁的中文会议纪要，使用 Markdown，包含：\n"
        "1. 会议概览；2. 关键讨论与结论；3. 行动项（负责人、任务、时间，未提及则标注未明确）；4. 风险与待确认事项。\n"
        "不要编造转录中不存在的人名、决定或日期。\n\n"
        f"转录内容：\n{transcript[:16000]}"
    )
    with httpx.Client(timeout=httpx.Timeout(90.0, connect=10.0)) as client:
        response = client.post(
            _url(settings, "chat/completions"),
            headers=_headers(settings),
            json={"model": settings.ai_model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.2},
        )
    if response.is_error:
        raise RuntimeError(_response_detail(response))
    return str(response.json().get("choices", [{}])[0].get("message", {}).get("content", "")).strip()


def process_recording_ai(recording_id: str) -> None:
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        if recording is None or recording.status != "completed":
            return
        settings = get_system_settings(db, recording.tenant_id)
        if not settings.ai_enabled or (not settings.transcription_enabled and not settings.summary_enabled):
            return
        recording.ai_status = "processing"
        recording.ai_error = None
        db.commit()
        path = None
        try:
            _api_key(settings)
            if settings.transcription_enabled and not recording.transcript:
                with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as target:
                    path = target.name
                storage.download_file(recording.object_key, path)
                recording.transcript = _transcribe(settings, path)
                db.commit()
            if settings.summary_enabled and recording.transcript:
                recording.summary = _summarize(settings, recording.transcript)
            recording.ai_status = "completed"
            db.commit()
        except Exception as exc:
            recording.ai_status = "failed"
            recording.ai_error = str(exc)[:500]
            db.commit()
            logger.warning("AI 会议内容处理失败: %s, %s", recording_id, exc)
        finally:
            if path:
                try:
                    os.unlink(path)
                except OSError:
                    pass


def schedule_recording_ai(recording_id: str) -> None:
    async def run() -> None:
        await asyncio.to_thread(process_recording_ai, recording_id)

    task = asyncio.create_task(run())
    AI_TASKS.add(task)
    task.add_done_callback(AI_TASKS.discard)
