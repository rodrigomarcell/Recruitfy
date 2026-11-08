"""Servidor web do simulador de entrevistas."""
from __future__ import annotations

import asyncio
import logging
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import interview, speech
from .config import ROOT, settings
from .llm import LLMError, build_llm
from .resume import extract_resume_text

log = logging.getLogger("recruiter-sim")


@asynccontextmanager
async def lifespan(_app):
    threading.Thread(target=speech.warmup, daemon=True).start()
    yield


app = FastAPI(title="Recruiter Sim", lifespan=lifespan)


@app.exception_handler(Exception)
async def unhandled(request, exc: Exception):
    """Mostra o erro real na interface em vez de um 500 genérico."""
    log.exception("erro não tratado em %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": f"{type(exc).__name__}: {exc}"})


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)
WEB = ROOT / "web"


def _llm():
    try:
        return build_llm()
    except LLMError as e:
        raise HTTPException(500, str(e))


def _session(sid: str) -> interview.Session:
    s = interview.SESSIONS.get(sid)
    if not s:
        raise HTTPException(404, "Sessão não encontrada (o servidor foi reiniciado?)")
    return s


@app.get("/api/config")
def get_config():
    return {
        "interviewer_name": settings.interviewer_name,
        "company_name": settings.company_name,
        "lang": settings.interview_lang,
        "tts_engine": settings.tts_engine,
        "live_captions": settings.live_captions,
        "num_questions": settings.num_questions,
        "llm_provider": settings.llm_provider,
        "llm_model": settings.resolved_model,
    }


@app.get("/api/status")
def get_status():
    return speech.STATUS


@app.post("/api/session")
async def start_session(
    resume: UploadFile = File(...),
    role: str = Form(...),
    seniority: str = Form("Sênior"),
    extra: str = Form(""),
    num_questions: int = Form(0),
):
    data = await resume.read()
    try:
        text = extract_resume_text(resume.filename or "", data)
    except ValueError as e:
        raise HTTPException(400, str(e))
    n = num_questions if 3 <= num_questions <= 40 else None
    try:
        s, spoken = await interview.create_session(_llm(), text, role.strip(), seniority.strip(), extra.strip(), n)
    except LLMError as e:
        raise HTTPException(502, str(e))
    return {"session_id": s.id, "spoken": spoken, "progress": s.progress(),
            "summary": s.plan.get("candidate_summary", "")}


@app.post("/api/session/{sid}/answer")
async def answer(sid: str, audio: UploadFile | None = File(None), text: str = Form("")):
    s = _session(sid)
    t0 = time.perf_counter()
    transcript = text.strip()
    if audio is not None:
        raw = await audio.read()
        if raw:
            suffix = "." + (audio.filename or "a.webm").rsplit(".", 1)[-1]
            try:
                transcript = await asyncio.to_thread(speech.transcribe, raw, suffix, s.vocabulary)
            except Exception as e:  # noqa: BLE001
                log.exception("falha na transcrição")
                raise HTTPException(500, f"Falha na transcrição: {e}")
    t1 = time.perf_counter()
    result = await interview.handle_answer(_llm(), s, transcript)
    t2 = time.perf_counter()
    print(f"[turno {s.current}/{s.num_questions}] transcrição {t1 - t0:.1f}s · LLM {t2 - t1:.1f}s", flush=True)
    return {"transcript": transcript, **result}


@app.post("/api/session/{sid}/report")
async def report(sid: str):
    s = _session(sid)
    s.finished = True
    try:
        return await interview.build_report(_llm(), s)
    except LLMError as e:
        raise HTTPException(502, str(e))


class SpeakIn(BaseModel):
    text: str


@app.post("/api/speak")
async def speak(body: SpeakIn):
    if settings.tts_engine != "kokoro":
        raise HTTPException(400, "TTS no servidor desativado (TTS_ENGINE=browser)")
    if speech.STATUS["tts"].startswith("error"):
        raise HTTPException(503, speech.STATUS["tts"])
    try:
        wav = await asyncio.to_thread(speech.synthesize_wav, body.text)
    except Exception as e:  # noqa: BLE001
        log.exception("falha no TTS")
        raise HTTPException(500, f"Falha no TTS: {e}")
    return Response(content=wav, media_type="audio/wav")


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/static", StaticFiles(directory=WEB), name="static")
