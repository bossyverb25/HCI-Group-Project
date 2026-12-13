# Invisible Interpreter

An adaptive, ambient conversational assistant built for **LZSCC.241 Human-Computer Interaction (Project 12: The Invisible Interpreter)**.

## Architecture

1. **System 1 — Listening & Transcription (`backend/transcription.py`)**:
   - Captures 16 kHz mono PCM audio in the browser (`static/audio-processor.js`) and streams it over a WebSocket to the Python backend.
   - Automatically uses a local **`whisper.cpp` Vulkan GPU server** (`large-v3-turbo-q5_0` on `127.0.0.1:8080`) when running, and falls back seamlessly to local **Faster-Whisper** (`base`) on machines without `whisper-server`.
   - Supports **English, German, and Spanish**, always-on **"Interpreter"** voice wake-word detection, and configurable **Auto Hesitation Detection**.

2. **System 2 — Judgment & Rolling Cache Manager (`backend/judgment.py`)**:
   - Continuously pre-generates and caches phrase completions over the last 30 seconds of context for **0 ms perceived latency** on `"I'm Stuck"` (or `Spacebar`).
   - Automatically logs anonymised interaction events to `logs/hci_events.csv` and `logs/hci_events.jsonl`.

3. **System 3 — Suggestion Engine (`backend/suggestion.py`)**:
   - Uses local **Ollama** (`qwen2.5:7b` by default, at `http://127.0.0.1:11434`) with localized raw token continuation to generate 1–10 phrase completions of configurable detail length (1–12 words).
   - Pairs with browser **Web Speech Synthesis** ("Audio Whisper" TTS) with automatic microphone muting during playback.

---

## One-Command Setup, Start & Uninstall Scripts (`scripts/`)

All setup, start, and cleanup scripts live in the `scripts/` folder and automatically resolve the repository root.

### Windows (PowerShell or Double-Click)
- **Setup & Run:** Double-click `scripts\setup_windows.bat` or run:
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\setup_windows.ps1
  ```
- **Quick Start:** Double-click `scripts\start_windows.bat` (or `.\scripts\start_windows.ps1`)
- **AMD Vulkan GPU `whisper.cpp` (`large-v3-turbo`):**
  - Build Vulkan binaries: `.\scripts\build_whispercpp_vulkan.ps1`
  - Launch GPU `whisper-server`: Double-click `scripts\start_whispercpp.bat`
- **Uninstall / Cleanup:** Double-click `scripts\uninstall_windows.bat`

### Ubuntu / Linux (Personal or University Lab Computers)
```bash
bash scripts/setup_ubuntu.sh
bash scripts/start_linux.sh
bash scripts/uninstall_linux.sh
```

### Fedora Linux
```bash
bash scripts/setup_fedora.sh
bash scripts/start_linux.sh
bash scripts/uninstall_linux.sh
```

---

## AI-Use & Simulation Statement (Coursework Requirement)
- **Simulated Components:** In accordance with the Project 12 brief, the "brain-sensing" signal is simulated via the manual **"I'm Stuck"** button (`Spacebar`), the **"Interpreter"** voice wake-word, and audio hesitation/pause detection.
- **AI Tools Used:** Designed and implemented with assistance from Google Antigravity (Gemini) for FastAPI/WebSocket scaffolding, Web Audio PCM capture, Faster-Whisper / whisper.cpp / Ollama integration, and responsive UI design.
