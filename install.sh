#!/usr/bin/env bash
# Recruiter Sim — instalador para Linux e macOS
# Uso (dentro da pasta do projeto):  bash install.sh
set -euo pipefail
cd "$(dirname "$0")"

c_step=$'\033[36m'; c_ok=$'\033[32m'; c_note=$'\033[33m'; c_err=$'\033[31m'; c_off=$'\033[0m'
step() { printf '\n%s==> %s%s\n' "$c_step" "$1" "$c_off"; }
ok()   { printf '    %s%s%s\n' "$c_ok" "$1" "$c_off"; }
note() { printf '    %s%s%s\n' "$c_note" "$1" "$c_off"; }
ask_yes_no() {  # ask_yes_no "pergunta" s|n
  local default="$2" suffix answer
  if [ "$default" = "s" ]; then suffix="[S/n]"; else suffix="[s/N]"; fi
  read -r -p "    $1 $suffix " answer || true
  answer="$(printf '%s' "${answer:-$default}" | tr '[:upper:]' '[:lower:]')"
  case "$answer" in s*|y*) return 0 ;; *) return 1 ;; esac
}

printf '\n  Recruiter Sim — instalador\n  Simulador de entrevista técnica por voz\n'

# ------------------------------------------------------------------ 1. Python
step "Procurando Python 3.10 ou mais novo"
PY=""; PY_VER=""
for cand in python3.12 python3.11 python3.10 python3 python; do
  command -v "$cand" >/dev/null 2>&1 || continue
  ver="$("$cand" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null)" || continue
  major="${ver%%.*}"; minor="${ver#*.}"
  if [ "$major" -eq 3 ] && [ "$minor" -ge 10 ]; then PY="$cand"; PY_VER="$ver"; break; fi
done
if [ -z "$PY" ]; then
  printf '    %sPython 3.10+ não encontrado.%s\n' "$c_err" "$c_off"
  echo "    Instale o Python 3.12 (https://www.python.org/downloads/ ou o gerenciador do seu sistema) e rode de novo."
  exit 1
fi
ok "Python $PY_VER encontrado ($PY)"

# ------------------------------------------------------------------ 2. Ambiente virtual
step "Criando o ambiente virtual (.venv)"
VENV_PY=".venv/bin/python"
if [ -x "$VENV_PY" ]; then
  ok "Já existe, reaproveitando"
else
  if ! "$PY" -m venv .venv; then
    printf '    %sFalha ao criar o ambiente virtual.%s\n' "$c_err" "$c_off"
    echo "    No Debian/Ubuntu instale o pacote do venv:  sudo apt install python3-venv"
    exit 1
  fi
  ok "Criado"
fi

# ------------------------------------------------------------------ 3. Dependências
step "Instalando dependências (pode levar alguns minutos)"
"$VENV_PY" -m pip install --upgrade pip --quiet --disable-pip-version-check
"$VENV_PY" -m pip install -r requirements.txt --disable-pip-version-check
ok "Dependências instaladas"

# ------------------------------------------------------------------ 4. Voz neural (opcional)
step "Voz da IA"
echo "    Padrão: voz do próprio navegador (funciona sem instalar nada)."
echo "    Opcional: voz neural Kokoro, mais natural (~2 GB, exige o eSpeak NG)."
USE_KOKORO=0
if ask_yes_no "Instalar a voz neural Kokoro?" n; then
  if [ "${PY_VER#*.}" -ge 13 ]; then
    note "O Kokoro ainda não suporta Python $PY_VER (precisa de 3.10 a 3.12)."
  elif "$VENV_PY" -m pip install -r requirements-voice.txt --disable-pip-version-check; then
    if command -v espeak-ng >/dev/null 2>&1; then
      USE_KOKORO=1; ok "Kokoro instalado e eSpeak NG encontrado"
    else
      note "Kokoro instalado, mas falta o eSpeak NG (necessário para a voz em português):"
      note "  Ubuntu/Debian:  sudo apt install espeak-ng      macOS:  brew install espeak-ng"
      note "Depois, troque TTS_ENGINE=browser por TTS_ENGINE=kokoro no arquivo .env."
    fi
  else
    note "Falha ao instalar o Kokoro; seguindo com a voz do navegador."
  fi
fi

# ------------------------------------------------------------------ 5. Configuração (.env)
set_env() {  # set_env CHAVE valor — edita o .env com o Python do venv (seguro para qualquer caractere)
  "$VENV_PY" - "$1" "$2" <<'PY'
import re, sys
from pathlib import Path
key, value = sys.argv[1], sys.argv[2]
p = Path(".env")
text = p.read_text(encoding="utf-8-sig")
rx = re.compile(r"(?m)^" + re.escape(key) + r"=.*$")
line = f"{key}={value}"
text = rx.sub(lambda m: line, text, count=1) if rx.search(text) else text.rstrip() + f"\n{line}\n"
p.write_text(text, encoding="utf-8")
PY
}

step "Configurando o modelo de IA"
CONFIGURE=1
if [ -f .env ]; then
  if ask_yes_no "Já existe um .env. Reconfigurar o modelo de IA?" n; then CONFIGURE=1; else CONFIGURE=0; fi
fi
if [ "$CONFIGURE" -eq 1 ]; then
  [ -f .env ] || cp .env.example .env
  echo "    1) Gemini    — chave gratuita em https://aistudio.google.com/apikey"
  echo "    2) Anthropic — chave em https://console.anthropic.com (cobrança por uso)"
  echo "    3) OpenAI    — chave em https://platform.openai.com"
  echo "    4) Ollama    — roda no seu computador, grátis, sem chave (https://ollama.com)"
  read -r -p "    Escolha [1] " choice || true
  case "${choice:-1}" in
    2) provider=anthropic; base_url="";                         model="claude-sonnet-5-5"; effort="";    needs_key=1 ;;
    3) provider=openai;    base_url="https://api.openai.com/v1"; model="";                  effort="";    needs_key=1 ;;
    4) provider=ollama;    base_url="";                         model="qwen2.5:7b";        effort="";    needs_key=0 ;;
    *) provider=openai;    base_url="https://generativelanguage.googleapis.com/v1beta/openai"
       model="gemini-3.8-flash"; effort="low"; needs_key=1 ;;
  esac
  if [ -n "$model" ]; then read -r -p "    Modelo [$model] " typed || true
  else read -r -p "    Nome do modelo: " typed || true; fi
  model="${typed:-$model}"

  api_key=""
  if [ "$needs_key" -eq 1 ]; then
    while true; do
      read -r -s -p "    Cole sua chave de API (ela não aparece na tela): " api_key || true
      echo
      api_key="$(printf '%s' "$api_key" | tr -d '[:space:]"'"'"'')"
      if [ -z "$api_key" ]; then
        note "Sem chave por enquanto: preencha LLM_API_KEY no .env depois."; break
      fi
      # Mostra só o começo e o fim, para conferir se a colagem veio inteira.
      if [ "${#api_key}" -gt 10 ]; then
        echo "    Chave recebida: ${api_key:0:4}...${api_key: -4}  (${#api_key} caracteres)"
      else
        echo "    Chave recebida: (muito curta, ${#api_key} caracteres)"
      fi
      if ask_yes_no "O começo e o fim conferem com a sua chave?" s; then break; fi
      note "Vamos tentar de novo."
    done
  fi

  set_env LLM_PROVIDER "$provider"
  set_env LLM_BASE_URL "$base_url"
  set_env LLM_API_KEY "$api_key"
  set_env LLM_MODEL "$model"
  set_env LLM_REASONING_EFFORT "$effort"
  [ "$USE_KOKORO" -eq 1 ] && set_env TTS_ENGINE kokoro
  chmod 600 .env
  ok "Configuração salva em .env"

  if [ "$provider" = "ollama" ]; then
    if command -v ollama >/dev/null 2>&1; then
      if ask_yes_no "Baixar o modelo $model no Ollama agora?" s; then ollama pull "$model"; fi
    else
      note "Instale o Ollama em https://ollama.com e rode:  ollama pull $model"
    fi
  fi
elif [ "$USE_KOKORO" -eq 1 ]; then
  set_env TTS_ENGINE kokoro
  ok "Voz Kokoro ativada no .env"
fi

# ------------------------------------------------------------------ Pronto
printf '\n  %sInstalação concluída!%s\n  Para iniciar sempre que quiser:\n      bash start.sh\n\n' "$c_ok" "$c_off"
if ask_yes_no "Iniciar agora?" s; then
  exec "$VENV_PY" run.py
fi
