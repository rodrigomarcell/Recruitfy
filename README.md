# Recruiter Sim 🎙️

Simulador de entrevista técnica por voz. Você envia o currículo, informa o cargo, e uma
recrutadora de IA conduz a entrevista numa tela estilo chamada de vídeo — com perguntas
faladas, legendas ao vivo e aprofundamentos quando a resposta fica rasa. No final, você
recebe uma avaliação honesta: nota geral, recomendação, nota por pergunta, o que faltou
e um plano de estudo.

Roda na sua máquina. Você escolhe o "cérebro": um modelo **local e gratuito** (Ollama)
ou **a sua própria chave de API** (Anthropic, OpenAI, Groq, OpenRouter, Gemini...).

## Como funciona

```
 microfone ──► VAD no navegador ──► faster-whisper (STT) ──► LLM recrutador ──► Kokoro (TTS) ──► alto-falante
                (detecta fim da fala)   termos do currículo       decide: próxima,         voz neural local
                                        ajudam a transcrição      aprofundar ou repetir
```

1. **Preparação** — o LLM lê o currículo e a vaga e monta um roteiro com N perguntas
   (padrão 17), calibradas pela senioridade, com os pontos-chave esperados de cada uma.
2. **Entrevista** — turno a turno. A recrutadora não dá feedback durante a conversa, como
   numa entrevista real. Se a resposta for vaga, ela pode aprofundar (limite configurável).
3. **Avaliação** — o LLM revisa a transcrição inteira contra os pontos esperados e gera o
   relatório. Dá para baixar em Markdown ou imprimir em PDF.

## Instalação

Requisitos: Python 3.10+, navegador Chrome/Edge/Firefox, ~2 GB livres para os modelos de voz.

```bash
git clone <este-repo> recruiter-sim && cd recruiter-sim
python -m venv .venv
# Windows: .venv\Scripts\activate   |   Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # Windows: copy .env.example .env
```

**Voz neural em português (Kokoro)** precisa do `espeak-ng` no sistema:

- Windows: instale o `.msi` em https://github.com/espeak-ng/espeak-ng/releases
- macOS: `brew install espeak-ng`
- Ubuntu/Debian: `sudo apt install espeak-ng`

Sem vontade de instalar? Use `TTS_ENGINE=browser` no `.env` e a voz do próprio navegador
é usada (qualidade menor, zero setup).

## Escolhendo o cérebro (LLM)

Edite o `.env`:

| Caminho | Custo | Qualidade da avaliação | Config |
|---|---|---|---|
| **Ollama local** | grátis | razoável (melhor com modelos ≥ 14B) | `LLM_PROVIDER=ollama`, `LLM_MODEL=qwen2.5:7b` |
| **Anthropic (sua chave)** | centavos por entrevista | alta | `LLM_PROVIDER=anthropic`, `LLM_API_KEY=sk-ant-...` |
| **OpenAI-compatível** | depende | depende do modelo | `LLM_PROVIDER=openai`, `LLM_BASE_URL=...`, `LLM_API_KEY=...` |

Para Ollama: instale em https://ollama.com e rode `ollama pull qwen2.5:7b` antes.

> Sua chave fica só no seu `.env`, na sua máquina. O app só fala com o provedor que você escolheu.

## Rodando

```bash
python run.py
```

Abra http://127.0.0.1:8000, envie o currículo, informe o cargo e clique em **Entrar na entrevista**.
Na primeira execução, os modelos de voz são baixados (pode demorar alguns minutos).

### Durante a entrevista

- Responda falando. Depois de ~2,5 s de silêncio, a resposta é enviada automaticamente.
- **Terminei de responder** envia na hora. **Repetir** repete a última fala.
- **Digitar** permite responder por texto (útil para testar sem microfone).
- **Encerrar** termina antes e avalia só o que foi respondido.
- Use fone de ouvido para evitar eco.

## Configuração

Tudo no `.env` — veja os comentários em [`.env.example`](.env.example). Os mais usados:

- `NUM_QUESTIONS` — quantidade de perguntas do roteiro (padrão 17).
- `MAX_FOLLOWUPS` — aprofundamentos extras na entrevista toda (padrão 3).
- `STT_MODEL` — `small` em CPU; `medium` ou `large-v3` com GPU para transcrever melhor.
- `INTERVIEW_LANG=en` — entrevista em inglês (use `TTS_VOICE=af_heart`).

## Estrutura

```
app/
  config.py      leitura do .env
  llm.py         provedores (Anthropic + OpenAI-compatível) e extração robusta de JSON
  prompts.py     prompts do roteiro, do turno e da avaliação
  interview.py   máquina de estados da entrevista
  speech.py      faster-whisper (STT) e Kokoro (TTS)
  resume.py      leitura de PDF/DOCX/TXT
  main.py        API FastAPI
web/             interface (HTML/CSS/JS puro, sem build)
```

## Limitações conhecidas

- Sessões ficam em memória: reiniciar o servidor perde a entrevista em andamento.
- PDF escaneado (imagem) não é lido; exporte o currículo como texto/DOCX.
- Modelos locais pequenos (≤ 8B) às vezes geram notas infladas ou JSON quebrado — o app
  tenta de novo automaticamente, mas a avaliação é mais confiável com modelos maiores.
- A avaliação é uma simulação para treino, não substitui feedback de um entrevistador humano.

## Roadmap

- [ ] Histórico de entrevistas e evolução entre simulações
- [ ] Rubricas por senioridade e trilhas por stack (.NET, Java, front-end, dados...)
- [ ] Perguntas comportamentais (STAR)
- [ ] Streaming do TTS frase a frase para reduzir latência
- [ ] Modo live coding

## Licença

MIT
