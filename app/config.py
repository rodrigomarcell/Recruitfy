"""Configuração lida do .env (ou variáveis de ambiente)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(path: Path) -> None:
    """Loader mínimo de .env, sem dependência extra."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if value[:1] in ("'", '"'):
            value = value[1:].split(value[0], 1)[0]
        else:
            value = value.split(" #", 1)[0].split("\t#", 1)[0].strip()
        os.environ.setdefault(key.strip(), value)


# Usa os certificados do sistema operacional em TODAS as conexões HTTPS
# (LLM, download dos modelos de voz do Hugging Face...). Resolve
# CERTIFICATE_VERIFY_FAILED quando antivírus/proxy inspecionam HTTPS.
try:
    import truststore

    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = Path(__file__).resolve().parent.parent
_load_dotenv(ROOT / ".env")


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Settings:
    # LLM
    llm_provider: str = _env("LLM_PROVIDER", "ollama")  # ollama | anthropic | openai
    llm_model: str = _env("LLM_MODEL", "")
    llm_api_key: str = _env("LLM_API_KEY", "")
    llm_base_url: str = _env("LLM_BASE_URL", "")
    llm_timeout: float = float(_env("LLM_TIMEOUT", "300"))
    # Esforço de raciocínio para modelos que "pensam" (Gemini, o-series...):
    # none | low | medium | high. Vazio = padrão do provedor. Só para LLM_PROVIDER=openai/ollama.
    llm_reasoning_effort: str = _env("LLM_REASONING_EFFORT", "")
    # Modelo opcional (mais rápido) só para decidir aprofundamentos entre perguntas.
    llm_turn_model: str = _env("LLM_TURN_MODEL", "")
    # Prazo para essa decisão; estourou, a entrevista segue para a próxima pergunta.
    turn_timeout: float = float(_env("TURN_TIMEOUT", "8"))

    # Entrevista
    interview_lang: str = _env("INTERVIEW_LANG", "pt-BR")  # pt-BR | en
    num_questions: int = int(_env("NUM_QUESTIONS", "17"))
    max_followups: int = int(_env("MAX_FOLLOWUPS", "3"))
    interviewer_name: str = _env("INTERVIEWER_NAME", "Ana")
    company_name: str = _env("COMPANY_NAME", "TechCorp")

    # Voz
    stt_model: str = _env("STT_MODEL", "small")  # tiny | base | small | medium | large-v3
    stt_device: str = _env("STT_DEVICE", "auto")  # auto | cpu | cuda
    tts_engine: str = _env("TTS_ENGINE", "browser")  # browser | kokoro
    tts_voice: str = _env("TTS_VOICE", "pf_dora")
    tts_speed: float = float(_env("TTS_SPEED", "1.0"))
    # Legenda ao vivo da sua fala (Web Speech API do Chrome/Edge; o áudio vai
    # para o serviço de voz do navegador). A transcrição final é sempre do Whisper.
    live_captions: bool = _env("LIVE_CAPTIONS", "true").lower() in ("1", "true", "yes", "sim")

    host: str = _env("HOST", "127.0.0.1")
    port: int = int(_env("PORT", "8000"))

    @property
    def resolved_model(self) -> str:
        if self.llm_model:
            return self.llm_model
        return {
            "anthropic": "claude-sonnet-5-5",
            "openai": "gpt-4o-mini",
            "ollama": "qwen2.5:7b",
        }.get(self.llm_provider, "")

    @property
    def resolved_base_url(self) -> str:
        if self.llm_base_url:
            return self.llm_base_url.rstrip("/")
        return {
            "anthropic": "https://api.anthropic.com",
            "openai": "https://api.openai.com/v1",
            "ollama": "http://localhost:11434/v1",
        }.get(self.llm_provider, "")


settings = Settings()
