"""Voz: transcrição (faster-whisper) e síntese (Kokoro).

Os modelos são carregados sob demanda na primeira chamada, para o servidor
subir rápido e para o TTS ser opcional (TTS_ENGINE=browser).
"""
from __future__ import annotations

import io
import os
import tempfile
import threading
import wave

from .config import settings

_stt_model = None
_stt_lock = threading.Lock()
_tts_pipeline = None
_tts_lock = threading.Lock()


# ---------------------------------------------------------------- STT
def _get_stt():
    global _stt_model
    with _stt_lock:
        if _stt_model is None:
            from faster_whisper import WhisperModel
            device = settings.stt_device
            if device == "auto":
                try:
                    import ctranslate2
                    device = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
                except Exception:
                    device = "cpu"
            compute = "float16" if device == "cuda" else "int8"
            _stt_model = WhisperModel(settings.stt_model, device=device, compute_type=compute)
        return _stt_model


def transcribe(audio_bytes: bytes, suffix: str = ".webm", vocabulary: str = "") -> str:
    """Transcreve um áudio curto (uma resposta do candidato).

    `vocabulary` vira o initial_prompt do Whisper: termos técnicos do currículo
    e da vaga ajudam a acertar ".NET", "Kubernetes", "idempotência" etc.
    """
    model = _get_stt()
    lang = "pt" if settings.interview_lang.lower().startswith("pt") else "en"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
        f.write(audio_bytes)
        path = f.name
    try:
        segments, _info = model.transcribe(
            path,
            language=lang,
            vad_filter=True,
            beam_size=5,
            initial_prompt=vocabulary[:800] or None,
        )
        return " ".join(s.text.strip() for s in segments).strip()
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


# ---------------------------------------------------------------- TTS
def _get_tts():
    global _tts_pipeline
    with _tts_lock:
        if _tts_pipeline is None:
            from kokoro import KPipeline
            # 'p' = português do Brasil; 'a' = inglês americano
            lang_code = "p" if settings.interview_lang.lower().startswith("pt") else "a"
            _tts_pipeline = KPipeline(lang_code=lang_code)
        return _tts_pipeline


def synthesize_wav(text: str) -> bytes:
    """Gera WAV (24 kHz, mono, 16-bit) a partir do texto."""
    import numpy as np

    pipeline = _get_tts()
    chunks = []
    for _gs, _ps, audio in pipeline(text, voice=settings.tts_voice, speed=settings.tts_speed):
        if audio is None:
            continue
        arr = audio.numpy() if hasattr(audio, "numpy") else np.asarray(audio)
        chunks.append(arr)
    if not chunks:
        raise RuntimeError("TTS não gerou áudio")
    samples = np.concatenate(chunks)
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(pcm)
    return buf.getvalue()
