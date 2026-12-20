#!/usr/bin/env bash
# ==============================================================================
# Invisible Interpreter — Linux (Ubuntu & Fedora) Quick Start Script
# ==============================================================================
# Run from the repository root:
#   bash scripts/start_linux.sh
# ==============================================================================

set -e

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
export PATH="$HOME/.local/bin:$PATH"

if [ ! -d ".venv" ]; then
    echo "Error: .venv not found. Please run scripts/setup_ubuntu.sh or scripts/setup_fedora.sh first."
    exit 1
fi

if command -v ollama &>/dev/null; then
    if ! curl -fsS http://127.0.0.1:11434/api/tags &>/dev/null; then
        echo "Starting Ollama background server..."
        nohup ollama serve >/tmp/ollama_server.log 2>&1 &
        for _ in {1..20}; do
            if curl -fsS http://127.0.0.1:11434/api/tags &>/dev/null; then
                break
            fi
            sleep 0.3
        done
    fi
fi

echo "Activating .venv and starting Invisible Interpreter on http://localhost:8000 ..."
source .venv/bin/activate
python app.py
