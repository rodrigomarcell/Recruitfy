"""Atalho: python run.py"""
import uvicorn

from app.config import settings

if __name__ == "__main__":
    print(f"\n  Recruiter Sim → http://{settings.host}:{settings.port}")
    print(f"  LLM: {settings.llm_provider} / {settings.resolved_model}")
    print(f"  STT: faster-whisper ({settings.stt_model}) | TTS: {settings.tts_engine}\n")
    uvicorn.run("app.main:app", host=settings.host, port=settings.port)
