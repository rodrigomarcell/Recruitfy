# Recruiter Sim 🎙️

Simulador de **entrevista técnica por voz com IA**. O candidato envia o currículo, informa o cargo pretendido e uma recrutadora de IA conduz a entrevista numa tela estilo chamada de vídeo — com perguntas faladas, legendas ao vivo e aprofundamentos quando a resposta fica rasa. No final, recebe uma **avaliação honesta**: nota geral, recomendação, nota por pergunta, lacunas e um plano de estudo. Também é possível baixar o relatório em Markdown ou imprimir em PDF.

O servidor e a transcrição com Whisper rodam na sua máquina. Você pode usar um modelo local com Ollama ou LM Studio, ou conectar um provedor de IA com sua própria chave de API.

---

## Para que serve

- Treinar para entrevistas técnicas antes de uma vaga real.
- Receber feedback calibrado (sem inflação de nota) sobre conhecimento técnico, comunicação e lacunas.
- Praticar respostas faladas, com transcrição por voz, simulando a pressão de uma entrevista real.
- Gerar um roteiro de perguntas personalizado a partir do próprio currículo e da vaga.

É um **protótipo inicial** (sessões em memória, sem histórico), pensado para evoluir.

---

## Tecnologias

### Backend
- **Python 3.10 a 3.12**
- **FastAPI** + **Uvicorn** (API HTTP e servidor estático)
- **Pydantic** (modelos)
- **httpx** (chamadas aos provedores de LLM, com streaming SSE)
- **truststore** (certificados do sistema no Windows)
- **pypdf** e **python-docx** (leitura de currículo PDF/DOCX)
- **NumPy** + **faster-whisper** (transcrição de voz local)
- **kokoro** (opcional, voz neural local — traz PyTorch ~2 GB)

### Frontend (sem build)
- **HTML/CSS/JS puro** em `web/`
- **Web APIs do navegador**: `getUserMedia` (câmera + microfone), `MediaRecorder`, `Web Audio API` (VAD/medição de volume), `SpeechSynthesis` (voz do navegador), `SpeechRecognition` (legenda ao vivo), `MediaRecorder` para captura de áudio

### Voz
- **STT (speech-to-text):** faster-whisper rodando localmente, com VAD interno e `initial_prompt` com termos técnicos do currículo/vaga para melhorar ".NET", "Kubernetes", etc.
- **Decodificação de áudio:** PyAV (contorna incompatibilidades do PyAV novo com o faster-whisper).
- **TTS (text-to-speech):**
  - *browser* (padrão): voz do próprio navegador, sem instalar nada.
  - *kokoro* (opcional): voz neural local, gera WAV 24 kHz; precisa do **eSpeak NG** no sistema.

### IA / LLM
- Dois clientes cobrem todos os provedores:
  - `AnthropicClient` (API da Anthropic).
  - `OpenAICompatClient` (qualquer endpoint `/chat/completions`: OpenAI, Ollama, Groq, OpenRouter, Gemini via endpoint OpenAI-compatível, LM Studio…).
- Extração robusta de JSON de respostas (modelos locais costumam embrulhar em markdown).
- Retentativas automáticas quando o JSON vem inválido.

---

## Fluxo de uso

### 1. Preparação
1. O usuário envia o currículo (PDF/DOCX/TXT/MD), informa cargo, senioridade, número de perguntas e (opcional) descrição da vaga.
2. O LLM lê o currículo + vaga e monta um **roteiro** com N perguntas (padrão 17), calibradas pela senioridade, cada uma com pontos-chave esperados e uma lista de vocabulário técnico (ajuda a transcrição).
3. A interface mostra o progresso da geração em tempo real.

### 2. Entrevista
- Tela estilo chamada de vídeo: tile da recrutadora (IA) e tile do candidato (câmera própria).
- A recrutadora fala a pergunta (TTS) e ela aparece como legenda.
- O candidato responde falando; um **VAD no navegador** detecta ~2,5 s de silêncio e envia a resposta automaticamente.
- O áudio é transcrito pelo **faster-whisper** no servidor; o LLM decide a próxima ação:
  - `next`: avança para a próxima pergunta (com transição curta).
  - `follow_up`: aprofunda (limite configurável, máx. 1 por pergunta).
  - `clarify`: repete/reformula a pergunta (ex.: pedido de repetição ou falha de áudio).
- A recrutadora **não dá feedback** durante a conversa (como numa entrevista real).
- Controles: **Terminei de responder** (envia na hora), **Repetir**, **Digitar** (resposta por texto), **Encerrar** (termina e avalia o que foi respondido).
- Legenda ao vivo da fala do candidato (Web Speech API, opcional).

### 3. Avaliação
- O LLM revisa a transcrição inteira contra os pontos esperados e gera o relatório:
  - Nota geral (0–100) e recomendação (`Não recomendado` / `Talvez` / `Recomendado` / `Fortemente recomendado`).
  - Resumo da impressão geral, competências com nota/comentário, pergunta a pergunta (evidência, pontos fortes, lacunas, resposta ideal), comunicação, pontos fortes e plano de melhoria.
- É possível **baixar em Markdown** ou **imprimir em PDF**.

---

## Integrações

### Provedores de LLM (configurável via `.env`)
| Opção | Custo | Qualidade da avaliação | Onde conseguir |
|---|---|---|---|
| **Gemini** | camada gratuita | boa | chave em https://aistudio.google.com/apikey |
| **Anthropic** | centavos por entrevista | alta | chave em https://console.anthropic.com |
| **OpenAI** | centavos por entrevista | boa | chave em https://platform.openai.com |
| **Ollama** | grátis, roda no PC | razoável (melhor com modelos ≥ 14B) | https://ollama.com |
| Outros compatíveis (Groq, OpenRouter, LM Studio…) | varia | varia | endpoints OpenAI-compatíveis |

A chave fica só no `.env` (nunca vai para o git). Para trocar, rode o instalador de novo ou edite o `.env`.

### Voz da IA (TTS)
- **Browser (padrão):** `SpeechSynthesis` do navegador, sem instalar nada.
- **Kokoro (opcional, ~2 GB):** voz neural local via servidor (`/api/speak`), gera WAV. Requer `requirements-voice.txt` e **eSpeak NG** instalado:
  - Windows: `.msi` (x64) em https://github.com/espeak-ng/espeak-ng/releases/latest
  - Ubuntu/Debian: `sudo apt install espeak-ng`
  - macOS: `brew install espeak-ng`

### Transcrição (STT)
- **faster-whisper** local (modelos `tiny`/`base`/`small`/`medium`/`large-v3`), com suporte a GPU (CUDA) quando disponível.

### Mídia
- Câmera e microfone via `getUserMedia` (vídeo 1280×720, áudio com echo cancellation/noise suppression/AGC).

---

## Instalação

Você só precisa do **Python 3.10 a 3.12** ([python.org](https://www.python.org/downloads/) — no Windows, marque *Add python.exe to PATH*) e de uma chave de API ou do Ollama.

Baixe o projeto e, dentro da pasta, rode:

**Windows (PowerShell):**
```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**Linux / macOS:**
```bash
bash install.sh
```

O instalador cria o ambiente Python, instala as dependências, pergunta qual IA usar e pede a chave. No fim, oferece iniciar o app, que abre sozinho no navegador.

Para usar de novo depois:
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1   # Windows
```
```bash
bash start.sh                                           # Linux / macOS
```

### Instalação manual
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate   |   Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
pip install -r requirements-voice.txt   # opcional: voz neural
cp .env.example .env                    # edite o .env com sua IA e chave
python run.py
```

Na primeira execução, o modelo de transcrição (~500 MB) é baixado; o botão de entrar fica bloqueado até ele carregar.

### Durante a entrevista
- Responda falando. Depois de ~2,5 s de silêncio, a resposta é enviada automaticamente.
- **Terminei de responder** envia na hora. **Repetir** repete a última fala.
- **Digitar** permite responder por texto (útil para testar sem microfone).
- **Encerrar** termina antes e avalia só o que foi respondido.
- Use fone de ouvido para evitar eco.

---

## Configuração

Tudo no `.env` — veja os comentários em [`.env.example`](.env.example). Os mais usados:

- `NUM_QUESTIONS` — quantidade de perguntas do roteiro (padrão 17).
- `MAX_FOLLOWUPS` — aprofundamentos extras na entrevista toda (padrão 3).
- `STT_MODEL` — `small` em CPU; `medium` ou `large-v3` com GPU para transcrever melhor.
- `INTERVIEW_LANG=en` — entrevista em inglês (com Kokoro, use `TTS_VOICE=af_heart`).
- `LIVE_CAPTIONS=false` — desliga a legenda ao vivo da sua fala.
- `LLM_TURN_MODEL` / `TURN_TIMEOUT` — modelo mais rápido e prazo para decidir aprofundamentos.
- `LLM_REASONING_EFFORT` — esforço de raciocínio para modelos que "pensam".

---

## Privacidade

- O aplicativo inicia em `127.0.0.1`. As sessões ficam na memória e são descartadas ao reiniciar o servidor. Relatórios exportados ficam onde você os salvar.
- Com um provedor de IA na nuvem, o texto extraído do currículo, a descrição da vaga e as respostas transcritas são enviados ao provedor para gerar perguntas e feedback. Para testar, você pode usar um currículo fictício.
- O Whisper transcreve o áudio localmente. As legendas ao vivo podem enviar áudio ao serviço de reconhecimento do navegador. Configure `LIVE_CAPTIONS=false` para desativá-las.
- Guarde sua chave de API no `.env` local. O repositório inclui o `.env.example` com os campos de chave em branco.

---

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

---

## Limitações conhecidas

- Sessões ficam em memória: reiniciar o servidor perde a entrevista em andamento.
- PDF escaneado (imagem) não é lido; exporte o currículo como texto/DOCX.
- Modelos locais pequenos (≤ 8B) às vezes geram notas infladas ou JSON quebrado — o app tenta de novo automaticamente, mas a avaliação é mais confiável com modelos maiores.
- A avaliação é uma simulação para treino, não substitui feedback de um entrevistador humano.

---

## Roadmap

- [ ] Histórico de entrevistas e evolução entre simulações
- [ ] Rubricas por senioridade e trilhas por stack (.NET, Java, front-end, dados…)
- [ ] Perguntas comportamentais (STAR)
- [ ] Streaming do TTS frase a frase para reduzir latência
- [ ] Modo live coding

---

## Licença

MIT