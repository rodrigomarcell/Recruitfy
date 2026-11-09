"""Máquina de estados da entrevista."""
from __future__ import annotations

import asyncio
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from . import prompts
from .config import settings
from .llm import BaseLLM, LLMError, chat_json


@dataclass
class Session:
    id: str
    role: str
    seniority: str
    resume: str
    plan: dict[str, Any]
    num_questions: int
    max_followups: int
    current: int = 0                      # índice da pergunta atual no plano
    followups_used: int = 0
    transcript: list[dict[str, Any]] = field(default_factory=list)
    finished: bool = False
    report: dict[str, Any] | None = None
    started_at: str = field(default_factory=lambda: datetime.now().isoformat(timespec="seconds"))

    @property
    def questions(self) -> list[dict[str, Any]]:
        return self.plan["questions"]

    @property
    def vocabulary(self) -> str:
        words = self.plan.get("vocabulary", [])
        return f"{self.role}. " + ", ".join(str(w) for w in words)

    def current_exchange(self) -> list[dict[str, str]]:
        return self.transcript[self.current]["exchange"]

    def _open_question(self, idx: int) -> str:
        q = self.questions[idx]
        self.transcript.append({"question": q, "exchange": [{"role": "interviewer", "text": q["question"]}]})
        return q["question"]

    def progress(self) -> dict[str, int]:
        return {"current": min(self.current + 1, self.num_questions), "total": self.num_questions}


SESSIONS: dict[str, Session] = {}


def _validate_plan(plan: Any, n: int) -> dict[str, Any]:
    if not isinstance(plan, dict) or not isinstance(plan.get("questions"), list):
        raise LLMError("Plano de entrevista em formato inesperado")
    qs = [q for q in plan["questions"] if isinstance(q, dict) and str(q.get("question", "")).strip()]
    if len(qs) < max(3, n // 2):
        raise LLMError(f"O modelo gerou só {len(qs)} perguntas válidas; tente um modelo maior")
    for q in qs:
        q.setdefault("topic", "")
        q.setdefault("competency", "")
        q.setdefault("difficulty", "")
        if not isinstance(q.get("expected_points"), list):
            q["expected_points"] = []
    plan["questions"] = qs[:n]
    if not isinstance(plan.get("vocabulary"), list):
        plan["vocabulary"] = []
    return plan


_QUESTION_KEY = re.compile(r'"question"\s*:')


async def create_session(llm: BaseLLM, resume: str, role: str, seniority: str,
                         extra: str = "", num_questions: int | None = None,
                         progress=None) -> tuple[Session, str]:
    """`progress(perguntas_escritas, escrevendo)` é chamado conforme o modelo gera o roteiro."""
    n = num_questions or settings.num_questions
    system = prompts.PLAN_SYSTEM.format(lang=prompts.lang_instruction(settings.interview_lang),
                                        n=n, seniority=seniority)
    on_text = None
    if progress:
        def on_text(text: str) -> None:
            progress(len(_QUESTION_KEY.findall(text)), bool(text))
    plan = await chat_json(llm, system, prompts.plan_messages(resume, role, seniority, extra),
                           max_tokens=16000, on_text=on_text)
    plan = _validate_plan(plan, n)

    s = Session(id=uuid.uuid4().hex, role=role, seniority=seniority, resume=resume, plan=plan,
                num_questions=len(plan["questions"]), max_followups=settings.max_followups)
    SESSIONS[s.id] = s
    first = s._open_question(0)
    intro = prompts.greeting(settings.interview_lang, settings.interviewer_name,
                             settings.company_name, role, s.num_questions)
    return s, f"{intro} {first}"


# Pedidos de repetição são resolvidos na hora, sem esperar o LLM.
_REPEAT = re.compile(
    r"\b(repet\w*|n[aã]o entendi|como assim|de novo|pode falar novamente|"
    r"repeat|say (that|it) again|didn'?t (get|understand))\b", re.I)

# Transições neutras usadas quando a decisão do LLM não chega a tempo.
_ACKS_PT = ["Certo.", "Entendi.", "Ok, obrigada.", "Certo, vamos seguir.", "Entendido.", "Tudo bem."]
_ACKS_EN = ["Alright.", "Got it.", "Okay, thank you.", "Okay, let's move on.", "Understood.", "Sure."]


def _ack(s: "Session") -> str:
    acks = _ACKS_PT if settings.interview_lang.lower().startswith("pt") else _ACKS_EN
    return acks[s.current % len(acks)]


async def handle_answer(llm: BaseLLM, s: Session, answer: str) -> dict[str, Any]:
    """Registra a resposta e decide a próxima fala do entrevistador."""
    if s.finished:
        return {"spoken": "", "done": True, "progress": s.progress()}

    exchange = s.current_exchange()
    exchange.append({"role": "candidate", "text": answer or "(sem resposta)"})

    q = s.questions[s.current]
    followups_left = s.max_followups - s.followups_used
    asked_followups = sum(1 for t in exchange if t.get("kind") == "follow_up")
    allow_followup = followups_left > 0 and asked_followups == 0  # no máx. 1 por pergunta

    system = prompts.TURN_SYSTEM.format(
        name=settings.interviewer_name, company=settings.company_name, role=s.role,
        lang=prompts.lang_instruction(settings.interview_lang),
        followups_left=max(followups_left, 0),
        no_followups="" if allow_followup else
        "IMPORTANTE: não há aprofundamentos disponíveis para esta pergunta; NÃO use \"follow_up\".\n",
    )
    clarifications = sum(1 for t in exchange if t.get("kind") == "clarify")

    # Pedido curto de repetição: responde na hora.
    if clarifications < 2 and len(answer.split()) <= 12 and _REPEAT.search(answer or ""):
        is_pt = settings.interview_lang.lower().startswith("pt")
        spoken = ("Claro. " if is_pt else "Sure. ") + q["question"]
        exchange.append({"role": "interviewer", "text": spoken, "kind": "clarify"})
        return {"spoken": spoken, "done": False, "progress": s.progress()}

    t0 = time.perf_counter()
    try:
        decision = await asyncio.wait_for(
            chat_json(llm, system, prompts.turn_messages(q["question"], q["expected_points"], exchange),
                      max_tokens=2000, retries=0),
            timeout=settings.turn_timeout,
        )
        action = str(decision.get("action", "next"))
        spoken = str(decision.get("spoken", "")).strip()
    except asyncio.TimeoutError:
        print(f"    [llm] decisão do turno passou de {settings.turn_timeout:g}s; seguindo para a próxima pergunta",
              flush=True)
        action, spoken = "next", ""
    except LLMError as e:
        print(f"    [llm] decisão do turno falhou ({e}); seguindo", flush=True)
        action, spoken = "next", ""
    if action == "next" and not spoken:
        spoken = _ack(s)
    print(f"    [turno] ação: {action} em {time.perf_counter() - t0:.1f}s", flush=True)

    if action == "follow_up" and allow_followup and spoken:
        s.followups_used += 1
        exchange.append({"role": "interviewer", "text": spoken, "kind": "follow_up"})
        return {"spoken": spoken, "done": False, "progress": s.progress()}

    if action == "clarify" and spoken and clarifications < 2:
        exchange.append({"role": "interviewer", "text": spoken, "kind": "clarify"})
        return {"spoken": spoken, "done": False, "progress": s.progress()}

    # avança
    s.current += 1
    if s.current >= s.num_questions:
        s.finished = True
        closing = prompts.closing(settings.interview_lang)
        return {"spoken": f"{spoken} {closing}".strip(), "done": True, "progress": s.progress()}

    nxt = s._open_question(s.current)
    return {"spoken": f"{spoken} {nxt}".strip(), "done": False, "progress": s.progress()}


async def build_report(llm: BaseLLM, s: Session) -> dict[str, Any]:
    if s.report:
        return s.report
    answered = [t for t in s.transcript if any(x["role"] == "candidate" for x in t["exchange"])]
    if not answered:
        raise LLMError("Nenhuma resposta registrada ainda")
    system = prompts.REPORT_SYSTEM.format(role=s.role, seniority=s.seniority,
                                          lang=prompts.lang_instruction(settings.interview_lang))
    report = await chat_json(llm, system, prompts.report_messages(s.plan, answered), max_tokens=16000)
    if not isinstance(report, dict):
        raise LLMError("Relatório em formato inesperado")
    report["answered"] = len(answered)
    report["total"] = s.num_questions
    report["role"] = s.role
    report["seniority"] = s.seniority
    report["date"] = s.started_at
    report["transcript"] = [
        {"question": t["question"]["question"], "exchange": t["exchange"]} for t in answered
    ]
    s.report = report
    return report
