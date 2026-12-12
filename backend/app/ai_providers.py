from dataclasses import dataclass
from urllib.parse import urlparse


@dataclass(frozen=True)
class ProviderAdapter:
    value: str
    label: str
    default_base_url: str
    chat_path: str = "chat/completions"
    stt_path: str | None = None
    default_stt_model: str | None = None
    default_chat_model: str | None = None
    max_audio_seconds: int = 480
    max_audio_bytes: int = 25 * 1024 * 1024
    send_openai_stt_extras: bool = True
    supports_speaker_labels: bool = False
    models_list_path: str | None = "models"


PROVIDERS = {
    "openai": ProviderAdapter(
        value="openai",
        label="OpenAI",
        default_base_url="https://api.openai.com/v1",
        stt_path="audio/transcriptions",
        default_stt_model="whisper-1",
        default_chat_model="gpt-4o-mini",
        max_audio_seconds=1200,
    ),
    "minimax": ProviderAdapter(
        value="minimax",
        label="MiniMax",
        default_base_url="https://api.minimax.cn/v1",
        stt_path="speech_to_text",
        default_stt_model="asr-1.0",
        default_chat_model="MiniMax-M3.1-Flash",
        max_audio_seconds=480,
        max_audio_bytes=50 * 1024 * 1024,
        send_openai_stt_extras=False,
        supports_speaker_labels=True,
    ),
    "deepseek": ProviderAdapter(
        value="deepseek",
        label="DeepSeek",
        default_base_url="https://api.deepseek.com/v1",
        default_chat_model="deepseek-chat",
    ),
    "qwen": ProviderAdapter(
        value="qwen",
        label="通义千问",
        default_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        default_chat_model="qwen-plus",
    ),
    "zhipu": ProviderAdapter(
        value="zhipu",
        label="智谱 AI",
        default_base_url="https://open.bigmodel.cn/api/paas/v4",
        default_chat_model="glm-4-flash",
    ),
    "custom": ProviderAdapter(
        value="custom",
        label="OpenAI 兼容接口",
        default_base_url="",
        stt_path="audio/transcriptions",
    ),
}


def provider_adapter(provider: str | None, base_url: str = "") -> ProviderAdapter:
    normalized = (provider or "custom").strip().lower()
    if normalized == "custom":
        host = (urlparse(base_url).hostname or "").lower()
        if host in {"api.minimax.cn", "api.minimaxi.com"}:
            return PROVIDERS["minimax"]
    return PROVIDERS.get(normalized, PROVIDERS["custom"])


def supports_transcription(config) -> bool:
    adapter = provider_adapter(config.provider, config.base_url)
    return bool(config.supports_transcription or (adapter.value != "custom" and adapter.stt_path))


def transcription_options(config) -> tuple[ProviderAdapter, str, str]:
    adapter = provider_adapter(config.provider, config.base_url)
    path = (config.stt_path or adapter.stt_path or "").strip().strip("/")
    model = (config.stt_model or adapter.default_stt_model or config.model).strip()
    return adapter, path, model


def max_audio_seconds(config) -> int:
    adapter = provider_adapter(config.provider, config.base_url)
    configured = int(config.max_audio_seconds or 0)
    if configured > 0:
        return configured if adapter.value == "custom" else min(configured, adapter.max_audio_seconds)
    return adapter.max_audio_seconds
