https://github.com/bossyverb25/Invisible-Interpreter-Group-AB2

# Invisible Interpreter

An adaptive, ambient, 100% local conversational assistant built for **LZSCC.241 Human-Computer Interaction (Project 12: The Invisible Interpreter)**.

Invisible Interpreter listens quietly in the background during spoken conversations and surfaces natural next-phrase completions with **0 ms perceived latency** whenever the speaker momentarily gets stuck—without sending audio or transcripts to external cloud services.

---

## Demo Video

https://github.com/user-attachments/assets/3d3bc58f-c900-4193-921e-e81e969c1f0a

---

## Key Features

- **Real-Time Rolling Transcription:** Captures 16 kHz mono PCM audio in the browser via Web Audio (`AudioWorklet`) and streams it over WebSocket to a 30-second rolling buffer.
- **Dual Local Speech-to-Text Backends:** Automatically uses a local **`whisper.cpp` Vulkan GPU server** (`large-v3-turbo-q5_0` on `127.0.0.1:8080`) when running, and seamlessly falls back to local **Faster-Whisper** (`base`) on machines without `whisper-server`.
- **Zero-Latency Rolling Suggestion Cache:** Continuously pre-generates phrase completions in the background using local **Ollama** (`qwen2.5:7b` by default) so suggestions appear instantaneously when requested.
- **Three Trigger Modes:**
  1. **Manual:** Click **"I'm Stuck"** or press `Spacebar`.
  2. **Voice Wake-Word:** Say **"Interpreter"** (or *"Hey Interpreter"*, *"Dolmetscher"*, *"Intérprete"*)—the wake phrase is automatically stripped from the transcript and triggers suggestions.
  3. **Auto Hesitation Detection (Toggleable):** Detects mid-sentence pauses (configurable 1.0–4.5 s delay) combined with unfinished-clause, filler-word, and word-confidence cues.
- **Audio Whisper (TTS):** Uses browser Web Speech Synthesis to whisper suggestions into headphones—either on demand (tap any suggestion bubble) or automatically for the top suggestion—while muting the microphone during playback to prevent feedback loops.
- **Separate Interpreter & Interface Languages:** Independently configure **Interpreter Language** (speech recognition & suggestions) and **Interface Language** (UI buttons & menus) across **English**, **German (Deutsch)**, and **Spanish (Español)**.
- **Customizable Output:** Live sliders for **Suggestions count** (1–10), **Detail length** (1–12 words), and **Pause Delay** (1.0–4.5 s), plus privacy blur overlay on launch, one-click mic pause, and context reset.
- **Built-In HCI Evaluation Logging:** Automatically logs anonymised interaction events (triggers, cache latency, provider, settings changes, TTS usage) to `logs/hci_events.csv` and `logs/hci_events.jsonl`.

---

## Architecture

| Component | File | Responsibility |
| :--- | :--- | :--- |
| **Server & WebSocket Hub** | `app.py` | FastAPI + Uvicorn server (`http://localhost:8000`), `/api/status` health endpoint, and `/ws` WebSocket coordinator. |
| **System 1 — Listening & Transcription** | `backend/transcription.py` | 30 s rolling PCM buffer, energy-based VAD, `whisper.cpp` / Faster-Whisper transcription, wake-word detection, and hesitation detection. |
| **System 2 — Judgment & Cache Manager** | `backend/judgment.py` | Background pre-generation cache for 0 ms trigger latency and anonymised CSV/JSONL HCI event logging (`HCILogger`). |
| **System 3 — Suggestion Engine** | `backend/suggestion.py` | Local Ollama (`http://127.0.0.1:11434`) raw token continuation (`raw: True`), stutter/punctuation cleanup, and automatic model selection. |
| **Web App UI** | `static/index.html`, `static/app.js`, `static/style.css`, `static/audio-processor.js` | Responsive calm-tech interface, AudioWorklet PCM capture, Web Speech TTS, multilingual UI, and interactive settings. |

---

## Requirements

- **Browser:** Any modern desktop or mobile browser supporting the **Web Audio API** (`AudioWorklet`) and **Web Speech API** (e.g., Chrome, Edge, or Firefox) with microphone access enabled.

---

## Privacy & Data Handling

- **What is heard:** 16 kHz mono PCM audio is streamed into an in-memory 30-second rolling buffer while the microphone is active. Raw audio is never saved to disk.
- **What is kept:** Only anonymised interaction events (session UUID, timestamps, latency, provider, and settings) are stored locally in `logs/hci_events.csv` and `logs/hci_events.jsonl`—no participant names, personal data, or audio recordings.
- **What is sent:** Nothing leaves `localhost`. All speech-to-text and LLM inference runs 100% locally on the host machine.
- **Off switch:** Click the top-right **Mic** status pill or the **Pause microphone** button at any time to immediately stop audio capture.

---

## One-Command Setup, Start & Uninstall Scripts (`scripts/`)

All setup, start, and cleanup scripts live in the `scripts/` folder, automatically resolve the repository root, create a compatible Python (`3.10–3.13`) `.venv`, install dependencies, set up Ollama with `qwen2.5:7b`, and launch the app at `http://localhost:8000`.

### Windows (PowerShell or Double-Click)
- **Setup & Run:** Double-click `scripts\setup_windows.bat` or run:
  ```powershell
  powershell .\scripts\setup_windows.ps1
  ```
- **Quick Start:** Double-click `scripts\start_windows.bat` (or `.\scripts\start_windows.ps1`)
- **Optional — Local `whisper.cpp` Vulkan GPU Server (`large-v3-turbo`) (For AMD GPU support):**
  - Build Vulkan binaries from source (AMD/Vulkan GPUs): `.\scripts\build_whispercpp_vulkan.ps1`
  - Download & launch GPU `whisper-server`: Double-click `scripts\start_whispercpp.bat` (or run `.\scripts\setup_whispercpp_windows.ps1`)
- **Uninstall / Cleanup:** Double-click `scripts\uninstall_windows.bat` (or `.\scripts\uninstall_windows.ps1`)

### macOS
```bash
bash scripts/setup_mac.sh
bash scripts/start_mac.sh
bash scripts/uninstall_mac.sh
```

### Ubuntu / Linux (Personal or University Lab Machines)
```bash
bash scripts/setup_ubuntu.sh
bash scripts/start_linux.sh
bash scripts/uninstall_linux.sh
```
*(Supports rootless University Lab Mode by installing Ollama to `~/.local` when `sudo` is unavailable.)*

### Fedora Linux
```bash
bash scripts/setup_fedora.sh
bash scripts/start_linux.sh
bash scripts/uninstall_linux.sh
```

---

## Configuration (Optional Environment Variables)

- `OLLAMA_MODEL` — Override the default Ollama model (default: `qwen2.5:7b`).
- `OLLAMA_URL` — Override the Ollama server URL (default: `http://127.0.0.1:11434`).

---

## AI-Use & Simulation Statement (Coursework Requirement)

- **Simulated Components:** In accordance with the Project 12 brief, the "brain-sensing" signal is simulated via the manual **"I'm Stuck"** button (`Spacebar`), the **"Interpreter"** voice wake-word, and audio hesitation/pause detection.
- **AI Tools Used:** Designed and implemented with assistance from Google Antigravity (Gemini) for FastAPI/WebSocket scaffolding, Web Audio PCM capture, Faster-Whisper / `whisper.cpp` / and Ollama integration.
