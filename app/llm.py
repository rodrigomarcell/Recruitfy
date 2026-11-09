"""Provedores de LLM plugáveis.

Dois clientes cobrem tudo:
- AnthropicClient: API da Anthropic (chave do usuário).
- OpenAICompatClient: qualquer endpoint compatível com /chat/completions
  (OpenAI, Ollama local, Groq, OpenRouter, Gemini via endpoint OpenAI, LM Studio...).
"""
from __future__ import annotations

import json
import re
import time
from typing import Any

import httpx

from .config import settings


def _tls_verify():
    """Usa o repositório de certificados do sistema operacional quando possível.

    No Windows, antivírus e proxies corporativos costumam inspecionar HTTPS com
    um certificado próprio, instalado no Windows mas desconhecido pelo Python.
    O pacote `truststore` faz o Python confiar no mesmo repositório do sistema
    (o mesmo que o navegador usa), sem desligar a verificação.
    """
    try:
        import ssl
        import truststore
        return truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    except ImportError:
        return True


TLS_VERIFY = _tls_verify()


class LLMError(RuntimeError):
    pass


class BaseLLM:
    async def chat(self, system: str, messages: list[dict[str, str]],
                   max_tokens: int = 1500, temperature: float = 0.6) -> str:
        raise NotImplementedError

    async def chat_stream(self, system: str, messages: list[dict[str, str]], on_text,
                          max_tokens: int = 1500, temperature: float = 0.6) -> str:
        """Como chat(), mas chama on_text(texto_acumulado) conforme o modelo escreve."""
        text = await self.chat(system, messages, max_tokens=max_tokens, temperature=temperature)
        on_text(text)
        return text


async def _stream_lines(url: str, headers: dict, payload: dict, timeout: float, label: str):
    """Faz o POST em modo streaming (SSE) e devolve as linhas 'data:' já decodificadas."""
    try:
        async with httpx.AsyncClient(timeout=timeout, verify=TLS_VERIFY) as client:
            async with client.stream("POST", url, headers=headers, json=payload) as r:
                if r.status_code >= 400:
                    body = (await r.aread()).decode("utf-8", "replace")
                    raise LLMError(f"{label} {r.status_code}: {body[:400]}")
                async for line in r.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        yield json.loads(data)
                    except ValueError:
                        continue
    except httpx.TimeoutException as e:
        raise LLMError(
            f"O modelo ficou mais de {timeout:.0f}s sem responder. "
            "Aumente LLM_TIMEOUT no .env ou reduza o raciocínio com LLM_REASONING_EFFORT=low."
        ) from e
    except httpx.HTTPError as e:
        raise LLMError(f"Falha de rede ao chamar {label} ({type(e).__name__}): {e}") from e


class AnthropicClient(BaseLLM):
    def __init__(self, api_key: str, model: str, base_url: str, timeout: float):
        if not api_key:
            raise LLMError("LLM_PROVIDER=anthropic exige LLM_API_KEY no .env")
        self.api_key, self.model, self.base_url, self.timeout = api_key, model, base_url, timeout

    async def chat(self, system, messages, max_tokens=1500, temperature=0.6):
        try:
            async with httpx.AsyncClient(timeout=self.timeout, verify=TLS_VERIFY) as client:
                r = await client.post(
                    f"{self.base_url}/v1/messages",
                    headers={
                        "x-api-key": self.api_key,
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": self.model,
                        "system": system,
                        "messages": messages,
                        "max_tokens": max_tokens,
                        "temperature": temperature,
                    },
                )
        except httpx.HTTPError as e:
            raise LLMError(f"Falha de rede ao chamar a Anthropic ({type(e).__name__}): {e}") from e
        if r.status_code >= 400:
            raise LLMError(f"Anthropic {r.status_code}: {r.text[:400]}")
        data = r.json()
        return "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")


    async def chat_stream(self, system, messages, on_text, max_tokens=1500, temperature=0.6):
        payload = {"model": self.model, "system": system, "messages": messages,
                   "max_tokens": max_tokens, "temperature": temperature, "stream": True}
        headers = {"x-api-key": self.api_key, "anthropic-version": "2023-06-01",
                   "content-type": "application/json"}
        parts: list[str] = []
        async for ev in _stream_lines(f"{self.base_url}/v1/messages", headers, payload, self.timeout, "Anthropic"):
            if ev.get("type") == "content_block_delta" and ev.get("delta", {}).get("type") == "text_delta":
                parts.append(ev["delta"]["text"])
                on_text("".join(parts))
            elif ev.get("type") == "error":
                raise LLMError(f"Anthropic: {ev.get('error')}")
        return "".join(parts)


class OpenAICompatClient(BaseLLM):
    def __init__(self, api_key: str, model: str, base_url: str, timeout: float):
        self.api_key, self.model, self.base_url, self.timeout = api_key, model, base_url, timeout

    async def chat(self, system, messages, max_tokens=1500, temperature=0.6):
        headers = {"content-type": "application/json"}
        if self.api_key:
            headers["authorization"] = f"Bearer {self.api_key}"
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, *messages],
            "max_tokens": max_tokens,
            "temperature": temperature,
        }
        if settings.llm_reasoning_effort:
            payload["reasoning_effort"] = settings.llm_reasoning_effort
        try:
            async with httpx.AsyncClient(timeout=self.timeout, verify=TLS_VERIFY) as client:
                r = await client.post(f"{self.base_url}/chat/completions", headers=headers, json=payload)
        except httpx.TimeoutException as e:
            raise LLMError(
                f"O modelo demorou mais de {self.timeout:.0f}s para responder. "
                "Aumente LLM_TIMEOUT no .env ou reduza o raciocínio com LLM_REASONING_EFFORT=low."
            ) from e
        except httpx.HTTPError as e:
            raise LLMError(f"Falha de rede ao chamar {self.base_url} ({type(e).__name__}): {e}") from e
        if r.status_code >= 400:
            raise LLMError(f"{self.base_url} {r.status_code}: {r.text[:400]}")
        try:
            data = r.json()
            return data["choices"][0]["message"].get("content") or ""
        except (ValueError, KeyError, IndexError, TypeError) as e:
            raise LLMError(f"Resposta inesperada de {self.base_url}: {r.text[:400]}") from e


async def _openai_stream(self, system, messages, on_text, max_tokens=1500, temperature=0.6):
    headers = {"content-type": "application/json"}
    if self.api_key:
        headers["authorization"] = f"Bearer {self.api_key}"
    payload = {"model": self.model, "messages": [{"role": "system", "content": system}, *messages],
               "max_tokens": max_tokens, "temperature": temperature, "stream": True}
    if settings.llm_reasoning_effort:
        payload["reasoning_effort"] = settings.llm_reasoning_effort
    parts: list[str] = []
    async for ev in _stream_lines(f"{self.base_url}/chat/completions", headers, payload, self.timeout, self.base_url):
        for choice in ev.get("choices") or []:
            delta = (choice.get("delta") or {}).get("content")
            if delta:
                parts.append(delta)
                on_text("".join(parts))
    return "".join(parts)


OpenAICompatClient.chat_stream = _openai_stream


def build_llm(model: str = "") -> BaseLLM:
    p = settings.llm_provider.lower()
    args = (settings.llm_api_key, model or settings.resolved_model, settings.resolved_base_url, settings.llm_timeout)
    if p == "anthropic":
        return AnthropicClient(*args)
    if p in ("openai", "ollama", "openai-compatible"):
        return OpenAICompatClient(*args)
    raise LLMError(f"LLM_PROVIDER desconhecido: {settings.llm_provider}")


def extract_json(text: str) -> Any:
    """Extrai o primeiro objeto/array JSON de uma resposta de LLM.

    Modelos locais costumam embrulhar o JSON em ```json ... ``` ou texto extra.
    """
    if not text:
        raise ValueError("resposta vazia")
    fenced = re.search(r"```(?:json)?\s*(.+?)```", text, re.S)
    candidate = fenced.group(1) if fenced else text
    try:
        return json.loads(candidate)
    except json.JSONDecodeError:
        pass
    # Varre buscando o primeiro bloco balanceado { } ou [ ].
    for opener, closer in (("{", "}"), ("[", "]")):
        start = candidate.find(opener)
        while start != -1:
            depth, in_str, esc = 0, False, False
            for i in range(start, len(candidate)):
                ch = candidate[i]
                if in_str:
                    if esc:
                        esc = False
                    elif ch == "\\":
                        esc = True
                    elif ch == '"':
                        in_str = False
                    continue
                if ch == '"':
                    in_str = True
                elif ch == opener:
                    depth += 1
                elif ch == closer:
                    depth -= 1
                    if depth == 0:
                        try:
                            return json.loads(candidate[start:i + 1])
                        except json.JSONDecodeError:
                            break
            start = candidate.find(opener, start + 1)
    raise ValueError("nenhum JSON válido encontrado na resposta do LLM")


async def chat_json(llm: BaseLLM, system: str, messages: list[dict[str, str]],
                    max_tokens: int = 3000, retries: int = 2, on_text=None) -> Any:
    """Chama o LLM e insiste até receber JSON válido."""
    last_err: Exception | None = None
    msgs = list(messages)
    for attempt in range(1, retries + 2):
        t0 = time.perf_counter()
        if on_text:
            on_text("")
            text = await llm.chat_stream(system, msgs, on_text, max_tokens=max_tokens, temperature=0.3)
        else:
            text = await llm.chat(system, msgs, max_tokens=max_tokens, temperature=0.3)
        print(f"    [llm] tentativa {attempt}: {time.perf_counter() - t0:.1f}s, {len(text)} caracteres", flush=True)
        try:
            return extract_json(text)
        except ValueError as e:
            last_err = e
            msgs = msgs + [
                {"role": "assistant", "content": text},
                {"role": "user", "content": "Sua resposta não era JSON válido. Responda APENAS com o JSON pedido, sem texto extra."},
            ]
    raise LLMError(f"LLM não devolveu JSON válido: {last_err}")
