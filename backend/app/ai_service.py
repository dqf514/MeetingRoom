import asyncio
import base64
import io
import json
import logging
import mimetypes
import os
from pathlib import Path
import subprocess
import tempfile
import time
import wave

import httpx

from . import storage
from .ai_providers import max_audio_seconds, provider_adapter, supports_transcription, transcription_options
from .db import SessionLocal
from .errors import AppError
from .minutes_service import markdown_to_html, screenshot_gallery_html
from .models import AIModel, AIUsage, ChatMessage, Meeting, MeetingActivity, ParticipantSession, Recording, SystemSetting
from .security import decrypt
from .settings_service import get_system_settings

logger = logging.getLogger("meetingroom")
AI_TASKS: set[asyncio.Task] = set()
MEETING_AI_TASKS: dict[str, asyncio.Task] = {}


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


def _response_detail(response: httpx.Response, url: str = "") -> str:
    body = response.text
    try:
        data = response.json()
        if isinstance(data, dict):
            if isinstance(data.get("error"), dict):
                body = str(data["error"].get("message") or data["error"].get("type") or response.text)
            elif data.get("message"):
                body = str(data["message"])
    except ValueError:
        pass
    context = f"HTTP {response.status_code}" + (f" {url}" if url else "")
    return f"{context}: {body[:400]}"[:500]


def _chat(config: SystemSetting | AIModel, messages: list[dict], max_tokens: int | None = None) -> tuple[dict, int]:
    body = {"model": _model_name(config), "messages": messages, "temperature": 0.2}
    if max_tokens is not None:
        body["max_tokens"] = max_tokens
    started = time.perf_counter()
    url = _url(config, provider_adapter(getattr(config, "provider", "custom"), _base_url(config)).chat_path)
    try:
        with httpx.Client(timeout=httpx.Timeout(90.0, connect=10.0)) as client:
            response = client.post(url, headers=_headers(config), json=body)
    except httpx.HTTPError as exc:
        raise RuntimeError(f"POST {url} 请求失败: {exc}") from exc
    latency = round((time.perf_counter() - started) * 1000)
    if response.is_error:
        raise RuntimeError(_response_detail(response, url))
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


def test_model_connection(model: AIModel, purpose: str = "chat") -> tuple[str, dict, int]:
    try:
        if purpose == "transcription":
            buffer = io.BytesIO()
            with wave.open(buffer, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(16000)
                wav.writeframes(b"\x00\x00" * 16000)
            with tempfile.TemporaryDirectory(prefix="meetingroom-stt-test-") as directory:
                path = Path(directory) / "silence.wav"
                path.write_bytes(buffer.getvalue())
                result = _transcribe(model, str(path))
            request = result["_request"]
            detail = f"转录连接成功：POST {request['url']} → HTTP {request['status']}（{request['latency_ms']} ms）"
            return detail, result, request["latency_ms"]
        data, latency = _chat(model, [{"role": "user", "content": "Reply with OK only."}], 8)
        content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        url = _url(model, provider_adapter(model.provider, model.base_url).chat_path)
        return f"连接成功：POST {url} → HTTP 200（{latency} ms），模型 {model.model} 返回：{str(content)[:80]}", data, latency
    except AppError:
        raise
    except Exception as exc:
        label = "语音转录" if purpose == "transcription" else "AI 对话"
        raise AppError("ai_test_failed", f"{label}连接失败：{str(exc)[:400]}", 502) from exc


def discover_models(config: AIModel) -> list[str]:
    try:
        url = _url(config, provider_adapter(config.provider, config.base_url).models_list_path or "models")
        with httpx.Client(timeout=httpx.Timeout(20.0, connect=10.0)) as client:
            response = client.get(url, headers={**_headers(config), "Accept": "application/json"})
        if response.is_error:
            raise RuntimeError(_response_detail(response, url))
        payload = response.json()
        entries = payload.get("data", payload.get("models", [])) if isinstance(payload, dict) else payload
        if not isinstance(entries, list):
            return []
        names = {
            str(entry.get("id") or entry.get("name") or "").strip() if isinstance(entry, dict) else str(entry).strip()
            for entry in entries
        }
        return sorted((name for name in names if name), key=str.casefold)[:200]
    except AppError:
        raise
    except Exception as exc:
        raise AppError("ai_discovery_failed", f"无法获取模型清单：{str(exc)[:300]}，可手动输入模型标识", 502) from exc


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
            supports_vision=False,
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
            stt_model=settings.ai_transcription_model,
            supports_transcription=True,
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
    if purpose == "transcription":
        adapter, path, stt_model = transcription_options(model)
        if not path or not supports_transcription(model):
            raise AppError("ai_provider_no_stt", "该服务商未启用语音转录，请配置支持转录的模型、端点和转录模型标识", 422)
        if not stt_model:
            raise AppError("ai_stt_model_required", "请填写语音转录模型标识", 422)
    return model


def _record_usage(db, config: AIModel, purpose: str, status: str, latency_ms: int, data: dict | None = None, error: str = "", recording_id: str | None = None) -> None:
    usage = (data or {}).get("usage") or {}
    prompt = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
    completion = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
    total = int(usage.get("total_tokens") or prompt + completion)
    db.add(AIUsage(
        tenant_id=config.tenant_id,
        model_id=config.id,
        model_name=transcription_options(config)[2] if purpose == "transcription" else config.model,
        purpose=purpose,
        recording_id=recording_id,
        status=status,
        prompt_tokens=prompt,
        completion_tokens=completion,
        total_tokens=total,
        latency_ms=latency_ms,
        error=error[:500],
    ))


AUDIO_CHUNK_SECONDS = 480
MAX_SCREENSHOTS = 6


def _timestamp(seconds: float) -> str:
    total = max(0, round(seconds))
    return f"{total // 3600:02d}:{total % 3600 // 60:02d}:{total % 60:02d}"


def _extract_audio(source_path: str, directory: Path, chunk_seconds: int = AUDIO_CHUNK_SECONDS) -> tuple[list[str], list[str]]:
    output_pattern = str(directory / "audio_%03d.mp3")
    command = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", source_path,
        "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "32k",
        "-f", "segment", "-segment_time", str(chunk_seconds), "-reset_timestamps", "1", output_pattern,
    ]
    try:
        subprocess.run(command, check=True, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=1800)
        chunks = [str(path) for path in sorted(directory.glob("audio_*.mp3"))]
        if not chunks:
            raise RuntimeError("ffmpeg 未生成音频文件")
        return chunks, []
    except (OSError, subprocess.SubprocessError, RuntimeError) as exc:
        logger.warning("录像音频提取失败，回退到原始文件: %s", exc)
        return [source_path], ["ffmpeg 音频提取未完成，已直接提交原始录像，上传量可能较大"]


def _transcribe(config: AIModel, path: str, db=None, recording_id: str | None = None) -> dict:
    started = time.perf_counter()
    adapter, stt_path, stt_model = transcription_options(config)
    if not stt_path:
        raise AppError("ai_provider_no_stt", "该服务商不提供兼容的语音转录接口", 422)
    if not stt_model:
        raise AppError("ai_stt_model_required", "请填写语音转录模型标识", 422)
    url = _url(config, stt_path)
    try:
        size = os.path.getsize(path)
        if size > adapter.max_audio_bytes:
            raise AppError("ai_audio_too_large", f"音频分片为 {size} 字节，超过服务商单次上限 {adapter.max_audio_bytes} 字节", 422)
        form = {"model": stt_model, "response_format": "verbose_json"}
        if adapter.send_openai_stt_extras:
            form["timestamp_granularities[]"] = "segment"
        mime_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as media, httpx.Client(timeout=httpx.Timeout(300.0, connect=10.0)) as client:
            response = client.post(
                url,
                headers=_headers(config),
                data=form,
                files={"file": (os.path.basename(path), media, mime_type)},
            )
        latency = round((time.perf_counter() - started) * 1000)
        if response.is_error:
            raise RuntimeError(_response_detail(response, url))
        content_type = response.headers.get("content-type", "")
        data = response.json() if "json" in content_type else {}
        text = str(data.get("text", "")).strip() if data else response.text.strip()
        segments = []
        for item in data.get("segments", []) if data else []:
            if not isinstance(item, dict):
                continue
            try:
                start = max(0.0, float(item.get("start", 0)))
                end = max(start, float(item.get("end", start)))
            except (TypeError, ValueError):
                continue
            segment_text = str(item.get("text", "")).strip()
            if segment_text:
                segment = {"start": start, "end": end, "text": segment_text}
                speaker = str(item.get("speaker") or "").strip()
                if speaker:
                    segment["speaker"] = speaker
                segments.append(segment)
        if not text:
            text = "\n".join(item["text"] for item in segments)
        if db is not None:
            _record_usage(db, config, "transcription", "success", latency, data, recording_id=recording_id)
        return {"text": text, "segments": segments, "_request": {"url": url, "status": response.status_code, "latency_ms": latency}}
    except httpx.HTTPError as exc:
        error = RuntimeError(f"POST {url} 请求失败: {exc}")
        if db is not None:
            _record_usage(db, config, "transcription", "failed", round((time.perf_counter() - started) * 1000), error=str(error), recording_id=recording_id)
        raise error from exc
    except Exception as exc:
        if db is not None:
            _record_usage(db, config, "transcription", "failed", round((time.perf_counter() - started) * 1000), error=str(exc), recording_id=recording_id)
        raise


def _transcribe_media(config: AIModel, paths: list[str], db, recording_id: str, chunk_seconds: int | None = None) -> tuple[str, list[dict]]:
    segments = []
    plain_parts = []
    offset_seconds = chunk_seconds or max_audio_seconds(config)
    for index, path in enumerate(paths):
        result = _transcribe(config, path, db, recording_id)
        offset = index * offset_seconds
        plain_parts.append(result["text"])
        for item in result["segments"]:
            segments.append({**item, "start": item["start"] + offset, "end": item["end"] + offset})
    if segments:
        text = "\n".join(
            f"[{_timestamp(item['start'])} - {_timestamp(item['end'])}] {item.get('speaker') + ': ' if item.get('speaker') else ''}{item['text']}"
            for item in segments
        )
    else:
        text = "\n".join(part for part in plain_parts if part).strip()
    return text, segments


def _summarize(config: AIModel, content: str, db=None, recording_id: str | None = None, screenshots: list[dict] | None = None) -> tuple[str, bool]:
    images = screenshots or []
    screenshot_section = (
        "6. 会议演示与截图分析：概括幻灯片、文档、白板及标记中的关键信息，说明它们与讨论、结论或行动项的关系；"
        "按演示主题归并连续截图，无法辨认的内容明确标注，不得臆测。\n"
        if images else ""
    )
    prompt = (
        "请根据以下会议资料生成准确、可执行的中文会议纪要，使用 Markdown，包含：\n"
        "1. 会议概览；2. 按发言人整理的关键观点、讨论与结论；3. 行动项（负责人、任务、时间，未提及则标注未明确）；"
        "4. 风险与待确认事项；5. 投票与签到结果（如有）。\n"
        f"{screenshot_section}"
        "综合会议信息、参会人时间线、聊天与协作活动、带时间戳的语音转录，以及随附的共享画面/白板截图。"
        "截图只用于理解文档、幻灯片和标记内容，不得根据人脸推断身份。\n"
        "转录中的 S1、S2 等标签只是服务商的说话人聚类结果，不是实名或可靠声纹。只有自我介绍、明确称呼或聊天等文字证据能够确认时，才使用参会人真实姓名；"
        "其余保留原说话人标签或使用“未知发言人”，并注明归属待复核。不得根据参会名单猜测声音身份，"
        "也不要编造资料中不存在的人名、决定、行动项或日期。\n\n"
        f"会议资料：\n{content[:60000]}"
    )
    if images:
        message_content = [{"type": "text", "text": prompt}]
        for index, image in enumerate(images, 1):
            message_content.append({"type": "text", "text": f"截图 {index}：{image['author']} 于 {image['created_at']} 保存，文件 {image['name']}"})
            message_content.append({"type": "image_url", "image_url": {"url": image["data_url"], "detail": "high"}})
    else:
        message_content = prompt

    def request(content):
        started = time.perf_counter()
        try:
            data, latency = _chat(config, [{"role": "user", "content": content}])
            if db is not None:
                _record_usage(db, config, "minutes", "success", latency, data, recording_id=recording_id)
            return str(data.get("choices", [{}])[0].get("message", {}).get("content", "")).strip()
        except Exception as exc:
            if db is not None:
                _record_usage(db, config, "minutes", "failed", round((time.perf_counter() - started) * 1000), error=str(exc), recording_id=recording_id)
            raise

    if not images:
        return request(message_content), False
    try:
        return request(message_content), True
    except Exception:
        logger.warning("多模态纪要生成失败，回退到纯文字: %s", recording_id)
        return request(prompt), False


def _meeting_screenshots(db, recording: Recording) -> list[ChatMessage]:
    query = db.query(ChatMessage).filter(
        ChatMessage.meeting_id == recording.meeting_id,
        ChatMessage.kind == "file",
        ChatMessage.file_key.is_not(None),
        ChatMessage.mime_type.like("image/%"),
    )
    if recording.started_at:
        query = query.filter(ChatMessage.created_at >= recording.started_at)
    if recording.ended_at:
        query = query.filter(ChatMessage.created_at <= recording.ended_at)
    items = list(reversed(query.order_by(ChatMessage.created_at.desc()).limit(200).all()))
    if len(items) <= MAX_SCREENSHOTS:
        return items
    indices = {round(index * (len(items) - 1) / (MAX_SCREENSHOTS - 1)) for index in range(MAX_SCREENSHOTS)}
    return [items[index] for index in sorted(indices)]


def _load_screenshots(messages: list[ChatMessage], directory: Path) -> tuple[list[dict], list[str]]:
    screenshots = []
    failures = 0
    for index, message in enumerate(messages):
        suffix = {"image/png": ".png", "image/webp": ".webp"}.get(message.mime_type, ".jpg")
        source = directory / f"screenshot_{index}{suffix}"
        converted = directory / f"screenshot_{index}_compressed.jpg"
        try:
            storage.download_file(message.file_key, str(source))
            try:
                subprocess.run([
                    "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                    "-frames:v", "1", "-vf", "scale=1280:720:force_original_aspect_ratio=decrease",
                    "-q:v", "4", str(converted),
                ], check=True, capture_output=True, timeout=60)
                image_path = converted
                mime_type = "image/jpeg"
            except (OSError, subprocess.SubprocessError):
                if source.stat().st_size > 2 * 1024 * 1024 or message.mime_type not in {"image/jpeg", "image/png", "image/webp"}:
                    raise RuntimeError("截图压缩失败")
                image_path = source
                mime_type = message.mime_type
            encoded = base64.b64encode(image_path.read_bytes()).decode("ascii")
            screenshots.append({
                "name": message.file_name or f"截图 {index + 1}",
                "author": message.author_name,
                "created_at": message.created_at.isoformat(),
                "data_url": f"data:{mime_type};base64,{encoded}",
            })
        except Exception as exc:
            failures += 1
            logger.warning("读取会议截图失败: %s, %s", message.id, exc)
    warnings = [f"{failures} 张会议截图读取或压缩失败，已跳过"] if failures else []
    return screenshots, warnings


def _meeting_context(db, recording: Recording) -> tuple[str, int]:
    meeting = db.get(Meeting, recording.meeting_id)
    if meeting is None:
        return "", 0
    sessions = db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting.id).order_by(ParticipantSession.joined_at.asc()).limit(500).all()
    participant_identities = {item.identity for item in sessions}
    lines = [
        f"会议主题：{meeting.title}",
        f"主持人：{meeting.host_name}",
        f"会议说明：{meeting.description or '无'}",
        f"实际开始：{meeting.started_at.isoformat() if meeting.started_at else '未记录'}",
        f"实际结束：{meeting.ended_at.isoformat() if meeting.ended_at else '未记录'}",
        f"录制开始：{recording.started_at.isoformat()}",
        f"录制结束：{recording.ended_at.isoformat() if recording.ended_at else '未记录'}",
        "参会人及入会时间线（姓名只作为证据，不代表声音身份）：",
    ]
    for session in sessions[:100]:
        lines.append(f"- {session.display_name}（{session.role}），入会 {session.joined_at.isoformat()}，离会 {session.left_at.isoformat() if session.left_at else '未记录'}")
    chats = db.query(ChatMessage).filter(ChatMessage.meeting_id == meeting.id).order_by(ChatMessage.created_at.desc()).limit(200).all()
    lines.append("聊天与附件：")
    for chat in reversed(chats):
        content = chat.file_name if chat.kind == "file" else chat.content
        lines.append(f"- {chat.created_at.isoformat()} {chat.author_name}: {str(content or '')[:2000]}")
    activities = db.query(MeetingActivity).filter(
        MeetingActivity.meeting_id == meeting.id,
        MeetingActivity.kind.in_(["poll", "poll_vote", "checkin", "checkin_response"]),
    ).order_by(MeetingActivity.created_at.desc()).limit(200).all()
    lines.append("投票与签到：")
    for activity in reversed(activities):
        payload = json.dumps(activity.payload or {}, ensure_ascii=False)[:1200]
        lines.append(f"- {activity.created_at.isoformat()} {activity.actor_name} {activity.kind}: {payload}")
    return "\n".join(lines)[:16000], len(participant_identities)


def process_recording_ai(recording_id: str, force: bool = False, automatic: bool = False) -> None:
    with SessionLocal() as db:
        recording = db.get(Recording, recording_id)
        if recording is None or recording.status != "completed":
            return
        meeting = db.get(Meeting, recording.meeting_id)
        if automatic and (meeting is None or meeting.status != "ended" or not meeting.recording_enabled):
            return
        settings = get_system_settings(db, recording.tenant_id)
        transcribe = settings.transcription_enabled and (settings.auto_transcription_enabled if automatic else True)
        summarize = settings.summary_enabled and (settings.auto_summary_enabled if automatic else True)
        if not settings.ai_enabled or (not transcribe and not summarize):
            return
        recording.ai_status = "processing"
        recording.ai_stage = "queued"
        recording.ai_error = None
        if force:
            recording.transcript = None
            recording.transcript_segments = []
            recording.summary = None
            recording.summary_html = None
        metadata = {"warnings": [], "automatic": automatic, "transcription": transcribe, "summary": summarize}
        recording.ai_metadata = dict(metadata)
        db.commit()
        try:
            context, participant_count = _meeting_context(db, recording)
            screenshot_messages = _meeting_screenshots(db, recording) if summarize else []
            metadata.update({"participant_count": participant_count, "screenshot_count": len(screenshot_messages), "screenshots_used": 0, "vision_used": False})
            recording.ai_metadata = dict(metadata)
            with tempfile.TemporaryDirectory(prefix="meetingroom-ai-") as temporary_directory:
                directory = Path(temporary_directory)
                if transcribe and (force or not recording.transcript):
                    model = resolve_model(db, recording.tenant_id, "transcription")
                    chunk_seconds = max_audio_seconds(model)
                    recording.ai_stage = "extracting"
                    db.commit()
                    source = directory / "recording.mp4"
                    storage.download_file(recording.object_key, str(source))
                    audio_paths, warnings = _extract_audio(str(source), directory, chunk_seconds)
                    metadata["warnings"].extend(warnings)
                    metadata["audio_format"] = "mp3" if audio_paths[0].endswith(".mp3") else "mp4"
                    metadata["audio_chunks"] = len(audio_paths)
                    metadata["audio_chunk_seconds"] = chunk_seconds
                    recording.ai_metadata = dict(metadata)
                    recording.ai_stage = "transcribing"
                    db.commit()
                    recording.transcript, recording.transcript_segments = _transcribe_media(model, audio_paths, db, recording.id, chunk_seconds)
                    db.commit()
                elif recording.transcript:
                    metadata["audio_format"] = "cached"
                    metadata["audio_chunks"] = 0

                if summarize:
                    recording.ai_stage = "analyzing"
                    recording.ai_metadata = dict(metadata)
                    db.commit()
                    model = resolve_model(db, recording.tenant_id, "minutes")
                    screenshots = []
                    if screenshot_messages:
                        screenshots, warnings = _load_screenshots(screenshot_messages, directory)
                        metadata["warnings"].extend(warnings)
                        if not model.supports_vision:
                            metadata["warnings"].append("默认纪要模型未启用图像输入，截图已嵌入纪要，但正文仅使用文字资料")
                    analysis_screenshots = screenshots if model.supports_vision else []
                    metadata["screenshots_embedded"] = len(screenshots)
                    content = f"{context}\n\n语音转录（时间戳为录像内近似时间）：\n{recording.transcript or '无可用语音转录'}"
                    summary, vision_used = _summarize(model, content, db, recording.id, analysis_screenshots)
                    if not summary:
                        raise RuntimeError("模型未返回会议纪要内容")
                    recording.summary = summary
                    recording.summary_html = markdown_to_html(summary) + screenshot_gallery_html(screenshots)
                    metadata["vision_used"] = vision_used
                    metadata["screenshots_used"] = len(screenshots) if vision_used else 0
                    if analysis_screenshots and not vision_used:
                        metadata["warnings"].append("图像分析调用未成功，截图已嵌入纪要，正文回退为纯文字纪要")
            recording.ai_metadata = dict(metadata)
            recording.ai_status = "completed"
            recording.ai_stage = "completed"
            db.commit()
        except Exception as exc:
            recording.ai_metadata = dict(metadata)
            recording.ai_status = "failed"
            recording.ai_stage = "failed"
            recording.ai_error = str(exc)[:1000]
            db.commit()
            logger.warning("AI 会议内容处理失败: %s, %s", recording_id, exc)


def automatic_ai_recordings(db, meeting: Meeting) -> list[Recording]:
    if meeting.status != "ended" or not meeting.recording_enabled:
        return []
    settings = get_system_settings(db, meeting.tenant_id)
    if not settings.ai_enabled:
        return []
    transcribe = settings.transcription_enabled and settings.auto_transcription_enabled
    summarize = settings.summary_enabled and settings.auto_summary_enabled
    if not transcribe and not summarize:
        return []
    recordings = db.query(Recording).filter(Recording.meeting_id == meeting.id, Recording.status == "completed").order_by(Recording.started_at.asc()).all()
    return [
        recording for recording in recordings
        if recording.ai_status != "processing" and ((transcribe and not recording.transcript) or (summarize and not recording.summary))
    ]


def process_meeting_ai(meeting_id: str) -> None:
    attempted: set[str] = set()
    while True:
        with SessionLocal() as db:
            meeting = db.get(Meeting, meeting_id)
            if meeting is None:
                return
            recording_ids = [recording.id for recording in automatic_ai_recordings(db, meeting) if recording.id not in attempted]
        if not recording_ids:
            return
        attempted.update(recording_ids)
        for recording_id in recording_ids:
            process_recording_ai(recording_id, automatic=True)


def schedule_meeting_ai(meeting_id: str) -> None:
    current = MEETING_AI_TASKS.get(meeting_id)
    if current is not None and not current.done():
        return
    with SessionLocal() as db:
        meeting = db.get(Meeting, meeting_id)
        if meeting is None or not automatic_ai_recordings(db, meeting):
            return

    async def run() -> None:
        await asyncio.to_thread(process_meeting_ai, meeting_id)

    task = asyncio.create_task(run())
    MEETING_AI_TASKS[meeting_id] = task

    def finish(completed: asyncio.Task) -> None:
        if MEETING_AI_TASKS.get(meeting_id) is completed:
            MEETING_AI_TASKS.pop(meeting_id, None)

    task.add_done_callback(finish)


def schedule_pending_automatic_ai() -> None:
    with SessionLocal() as db:
        meeting_ids = [row[0] for row in db.query(Meeting.id).filter(Meeting.status == "ended", Meeting.recording_enabled.is_(True)).all()]
    for meeting_id in meeting_ids:
        schedule_meeting_ai(meeting_id)


def schedule_recording_ai(recording_id: str, force: bool = False, automatic: bool = False) -> None:
    async def run() -> None:
        await asyncio.to_thread(process_recording_ai, recording_id, force, automatic)

    task = asyncio.create_task(run())
    AI_TASKS.add(task)
    task.add_done_callback(AI_TASKS.discard)
