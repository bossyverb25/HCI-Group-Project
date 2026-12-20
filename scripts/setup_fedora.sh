#!/usr/bin/env bash
# ==============================================================================
# Invisible Interpreter — Fedora Linux Setup & Runner
# ==============================================================================
# Run from the repository root:
#   bash scripts/setup_fedora.sh
# ==============================================================================

set -e

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

OLLAMA_MODEL="${OLLAMA_MODEL:-qwen2.5:7b}"
export PATH="$HOME/.local/bin:$PATH"

echo "=== [1/4] Checking Python (3.11 / 3.12 / 3.13) on Fedora ==="
PYTHON_BIN=""
for candidate in python3.12 python3.11 python3.13 python3; do
    if command -v "$candidate" &>/dev/null; then
        PY_VER=$("$candidate" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")')
        if [ "$PY_VER" != "3.14" ]; then
            PYTHON_BIN="$candidate"
            break
        fi
    fi
done

if [ -z "$PYTHON_BIN" ]; then
    echo "Python 3.14 detected without Python 3.12 installed. Installing python3.12 via dnf..."
    sudo dnf install -y python3.12
    PYTHON_BIN="python3.12"
fi

echo "Using Python interpreter: $PYTHON_BIN ($($PYTHON_BIN --version))"

if [ -d ".venv" ]; then
    VENV_VER=$(.venv/bin/python -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null || true)
    if [ "$VENV_VER" = "3.14" ]; then
        echo "Removing existing Python 3.14 .venv and rebuilding with $PYTHON_BIN..."
        rm -rf .venv
    fi
fi

if [ ! -d ".venv" ]; then
    echo "Creating Python virtual environment (.venv)..."
    "$PYTHON_BIN" -m venv .venv
fi

source .venv/bin/activate
echo "Installing Python dependencies from requirements.txt..."
pip install --upgrade pip
pip install -r requirements.txt

echo ""
echo "=== [2/4] Checking Ollama installation ==="
if ! command -v ollama &>/dev/null; then
    echo "Ollama not found. Installing Ollama..."
    curl -fsSL https://ollama.com/install.sh | sh
else
    echo "Ollama is already installed: $(command -v ollama)"
fi

echo ""
echo "=== [3/4] Starting Ollama service & pulling model ($OLLAMA_MODEL) ==="
if ! curl -fsS http://127.0.0.1:11434/api/tags &>/dev/null; then
    echo "Starting ollama serve in the background..."
    nohup ollama serve >/tmp/ollama_server.log 2>&1 &
    for _ in {1..20}; do
        if curl -fsS http://127.0.0.1:11434/api/tags &>/dev/null; then
            break
        fi
        sleep 0.5
    done
fi

echo "Ensuring model '$OLLAMA_MODEL' is downloaded..."
ollama pull "$OLLAMA_MODEL"

echo ""
echo "=== [4/4] Launching Invisible Interpreter on http://localhost:8000 ==="
python app.py
