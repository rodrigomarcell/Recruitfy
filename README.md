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

Você só precisa do **Python 3.10 a 3.12** ([python.org](https://www.python.org/downloads/) — no
Windows, marque *Add python.exe to PATH*) e de uma chave de API ou do Ollama (veja abaixo).

Baixe o projeto (botão **Code → Download ZIP** no GitHub, ou `git clone`) e, dentro da pasta, rode:

**Windows** (PowerShell):
```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**Linux / macOS:**
```bash
bash install.sh
```

O instalador cria o ambiente Python, instala as dependências, pergunta qual IA você quer usar
e pede a chave. No fim, oferece iniciar o app, que abre sozinho no navegador.

Para usar de novo depois:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1    # Windows
```
```bash
bash start.sh                                            # Linux / macOS
```

### Qual IA escolher

| Opção | Custo | Qualidade da avaliação | Onde conseguir |
|---|---|---|---|
| **Gemini** | camada gratuita | boa | chave em https://aistudio.google.com/apikey |
| **Anthropic** | centavos por entrevista | alta | chave em https://console.anthropic.com (cobrança separada da assinatura do app Claude) |
| **OpenAI** | centavos por entrevista | boa | chave em https://platform.openai.com |
| **Ollama** | grátis, roda no seu PC | razoável (melhor com modelos ≥ 14B) | https://ollama.com |

> Sua chave fica só no arquivo `.env`, na sua máquina, e nunca vai para o git.
> Para trocar de IA depois, rode o instalador de novo ou edite o `.env`.

### Voz da IA

Por padrão a recrutadora usa a **voz do navegador** — funciona sem instalar nada.
Para uma voz neural mais natural (**Kokoro**, ~2 GB), responda *sim* quando o instalador
perguntar. Ela também precisa do **eSpeak NG** no sistema:

- **Windows:** baixe o `.msi` (x64) na seção *Assets* de https://github.com/espeak-ng/espeak-ng/releases/latest e instale.
- **Ubuntu/Debian:** `sudo apt install espeak-ng`
- **macOS:** `brew install espeak-ng`

Depois, deixe `TTS_ENGINE=kokoro` no `.env` (o instalador já faz isso se encontrar o eSpeak NG).

### Instalação manual

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate   |   Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
pip install -r requirements-voice.txt   # opcional: voz neural
cp .env.example .env                    # edite o .env com sua IA e chave
python run.py
```

Na primeira execução, o modelo de transcrição (~500 MB) é baixado; o botão de entrar
fica bloqueado até ele carregar.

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
- `INTERVIEW_LANG=en` — entrevista em inglês (com Kokoro, use `TTS_VOICE=af_heart`).
- `LIVE_CAPTIONS=false` — desliga a legenda ao vivo da sua fala.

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
