"""Inicia o Recruiter Sim:  python run.py   (ou use start.ps1 / start.sh)"""
import os
import threading
import webbrowser

import uvicorn

from app.config import settings

if __name__ == "__main__":
    url = f"http://{settings.host}:{settings.port}"
    print(f"\n  Recruiter Sim → {url}")
    print(f"  LLM: {settings.llm_provider} / {settings.resolved_model}")
    print(f"  STT: faster-whisper ({settings.stt_model}) | TTS: {settings.tts_engine}")
    print("  Para encerrar: Ctrl+C\n")
    if os.environ.get("NO_BROWSER", "").lower() not in ("1", "true", "yes"):
        threading.Timer(2.0, webbrowser.open, args=[url]).start()
    uvicorn.run("app.main:app", host=settings.host, port=settings.port)
