#!/usr/bin/env bash
# Recruiter Sim — inicia o servidor e abre o navegador.  Uso:  bash start.sh
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  echo "Ambiente não encontrado. Rode primeiro:  bash install.sh"; exit 1
fi
if [ ! -f .env ]; then
  echo "Arquivo .env não encontrado. Rode o instalador para configurar."; exit 1
fi
exec .venv/bin/python run.py
