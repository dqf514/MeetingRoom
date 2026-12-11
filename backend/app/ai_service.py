import asyncio
import json
import logging
import os
import tempfile
import time

import httpx

from . import storage
from .db import SessionLocal
from .errors import AppError
from .models import AIModel, AIUsage, Meeting, MeetingActivity, Recording, SystemSetting
from .security import decrypt
from .settings_service import get_system_settings

logger = logging.getLogger("meetingroom")
AI_TASKS: set[asyncio.Task] = set()


def _api_key(config: SystemSetting | AIModel) -> str:
    encrypted = config.api_key_enc if isinstance(config, AIModel) else config.ai_api_key_enc
    if not encrypted:
        raise AppError("ai_not_configured", "请先配置模型 API Key", 422)
    return decrypt(encrypted)


def _base_url(config: SystemSetting | AIModel) -> str:
    return (config.base_url if isinstance(config, AIModel) else config.ai_base_url).strip().rstrip("/")


def _model_name(config: SystemSetting | AIModel) -> str:
    return config.model if isinstance(config, AIModel) else config.ai_model


def _headers(config: SystemSetting | AIModel) -> dict[str, str]:
    return {"Authorization": f"Bearer {_api_key(config)}"}


def _url(config: SystemSetting | AIModel, path: str) -> str:
    base = _base_url(config)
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


def _chat(config: SystemSetting | AIModel, messages: list[dict], max_tokens: int | None = None) -> tuple[dict, int]:
    body = {"model": _model_name(config), "messages": messages, "temperature": 0.2}
    if max_tokens is not None:
        body["max_tokens"] = max_tokens
    started = time.perf_counter()
    with httpx.Client(timeout=httpx.Timeout(90.0, connect=10.0)) as client:
        response = client.post(_url(config, "chat/completions"), headers=_headers(config), json=body)
    latency = round((time.perf_counter() - started) * 1000)
    if response.is_error:
        raise RuntimeError(_response_detail(response))
    return response.json(), latency


def test_ai_connection(settings: SystemSetting) -> str:
    try:
        data, _ = _chat(settings, [{"role": "user", "content": "Reply with OK only."}], 8)
        content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        return f"连接成功，模型 {settings.ai_model} 返回：{str(content)[:80]}"
    except AppError:
        raise
    except Exception as exc:
        raise AppError("ai_test_failed", f"无法连接 AI 服务：{str(exc)[:300]}", 502) from exc


def test_model_connection(model: AIModel) -> tuple[str, dict, int]:
    try:
        data, latency = _chat(model, [{"role": "user", "content": "Reply with OK only."}], 8)
        content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        return f"连接成功，模型 {model.model} 返回：{str(content)[:80]}", data, latency
    except AppError:
        raise
    except Exception as exc:
        raise AppError("ai_test_failed", f"无法连接 AI 服务：{str(exc)[:300]}", 502) from exc


def ensure_legacy_models(db, tenant_id: str) -> None:
    if db.query(AIModel.id).filter(AIModel.tenant_id == tenant_id).first() is not None:
        return
    settings = get_system_settings(db, tenant_id)
    if not settings.ai_api_key_enc:
        return
    db.add_all([
        AIModel(
            tenant_id=tenant_id,
            name="默认会议纪要 / 助手",
            provider=settings.ai_provider,
            base_url=settings.ai_base_url,
            api_key_enc=settings.ai_api_key_enc,
            model=settings.ai_model,
            default_minutes=True,
            default_assistant=True,
        ),
        AIModel(
            tenant_id=tenant_id,
            name="默认语音转录",
            provider=settings.ai_provider,
            base_url=settings.ai_base_url,
            api_key_enc=settings.ai_api_key_enc,
            model=settings.ai_transcription_model,
            default_transcription=True,
        ),
    ])
    db.commit()


def resolve_model(db, tenant_id: str, purpose: str) -> AIModel:
    ensure_legacy_models(db, tenant_id)
    field = {"minutes": AIModel.default_minutes, "transcription": AIModel.default_transcription, "assistant": AIModel.default_assistant}.get(purpose)
    if field is None:
        raise ValueError("未知模型用途")
    model = db.query(AIModel).filter(AIModel.tenant_id == tenant_id, AIModel.enabled.is_(True), field.is_(True)).first()
    if model is None:
        label = {"minutes": "会议纪要", "transcription": "语音转录", "assistant": "AI 助手"}[purpose]
        raise AppError("ai_model_not_configured", f"请先在 AI 模型管理中设置{label}的默认模型", 422)
    return model


def _record_usage(db, config: AIModel, purpose: str, status: str, latency_ms: int, data: dict | None = None, error: str = "", recording_id: str | None = None) -> None:
    usage = (data or {}).get("usage") or {}
    prompt = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
    completion = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
    total = int(usage.get("total_tokens") or prompt + completion)
    db.add(AIUsage(
        tenant_id=config.tenant_id,
        model_id=config.id,
        model_name=config.model,
        purpose=purpose,
        recording_id=recording_id,
        status=status,
        prompt_tokens=prompt,
        completion_tokens=completion,
        total_tokens=total,
        latency_ms=latency_ms,
        error=error[:500],
    ))


def _transcribe(config: AIModel, path: str, db=None, recording_id: str | None = None) -> str:
    started = time.perf_counter()
    try:
        with open(path, "rb") as media, httpx.Client(timeout=httpx.Timeout(180.0, connect=10.0)) as client:
            response = client.post(
                _url(config, "audio/transcriptions"),
                headers=_headers(config),
                data={"model": config.model, "response_format": "json"},
                files={"file": (os.path.basename(path), media, "video/mp4")},
            )
        latency = round((time.perf_counter() - started) * 1000)
        if response.is_error:
            raise RuntimeError(_response_detail(response))
        content_type = response.headers.get("content-type", "")
        data = response.json() if "json" in content_type else {}
        if db is not None:
            _record_usage(db, config, "transcription", "success", latency, data, recording_id=recording_id)
        return str(data.get("text", "")).strip() if data else response.text.strip()
    except Exception as exc:
        if db is not None:
            _record_usage(db, config, "transcription", "failed", round((time.perf_counter() - started) * 1000), error=str(exc), recording_id=recording_id)
        raise


def _summarize(config: AIModel, content: str, db=None, recording_id: str | None = None) -> str:
    prompt = (
        "请根据以下会议资料生成准确、可执行的中文会议纪要，使用 Markdown，包含：\n"
        "1. 会议概览；2. 关键讨论与结论；3. 行动项（负责人、任务、时间，未提及则标注未明确）；4. 风险与待确认事项；5. 投票与签到结果（如有）。\n"
        "综合会议信息、协作活动和语音转录，不要编造资料中不存在的人名、决定或日期。\n\n"
        f"会议资料：\n{content[:30000]}"
    )
    started = time.perf_counter()
    try:
        data, latency = _chat(config, [{"role": "user", "content": prompt}])
        if db is not None:
            _record_usage(db, config, "minutes", "success", latency, data, recording_id=recording_id)
        return str(data.get("choices", [{}])[0].get("message", {}).get("content", "")).strip()
    except Exception as exc:
        if db is not None:
            _record_usage(db, config, "minutes", "failed", round((time.perf_counter() - started) * 1000), error=str(exc), recording_id=recording_id)
        raise


def _meeting_context(db, recording: Recording) -> str:
    meeting = db.get(Meeting, recording.meeting_id)
    if meeting is None:
        return ""
    activities = db.query(MeetingActivity).filter(
        MeetingActivity.meeting_id == meeting.id,
        MeetingActivity.kind.in_(["chat", "chat_file", "poll", "poll_vote", "checkin", "checkin_response"]),
    ).order_by(MeetingActivity.created_at.desc()).limit(200).all()
    lines = [
        f"会议主题：{meeting.title}",
        f"主持人：{meeting.host_name}",
        f"会议说明：{meeting.description or '无'}",
        f"实际开始：{meeting.started_at.isoformat() if meeting.started_at else '未记录'}",
        f"实际结束：{meeting.ended_at.isoformat() if meeting.ended_at else '未记录'}",
        "协作活动：",
    ]
    for activity in reversed(activities):
        payload = json.dumps(activity.payload or {}, ensure_ascii=False)[:1200]
        lines.append(f"- {activity.created_at.isoformat()} {activity.actor_name} {activity.kind}: {payload}")
    return "\n".join(lines)[:8000]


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
            if settings.transcription_enabled and not recording.transcript:
                model = resolve_model(db, recording.tenant_id, "transcription")
                _api_key(model)
                with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as target:
                    path = target.name
                storage.download_file(recording.object_key, path)
                recording.transcript = _transcribe(model, path, db, recording.id)
                db.commit()
            if settings.summary_enabled and recording.transcript:
                model = resolve_model(db, recording.tenant_id, "minutes")
                context = _meeting_context(db, recording)
                recording.summary = _summarize(model, f"{context}\n\n语音转录：\n{recording.transcript}", db, recording.id)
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
