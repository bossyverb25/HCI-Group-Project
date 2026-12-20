"""
System 1: Listening & Transcription System
------------------------------------------
Maintains a rolling 30-second 16kHz mono PCM audio buffer per client session
and uses multilingual Faster-Whisper (`base` by default) with energy-based
Voice Activity Detection (VAD) to transcribe speech continuously in the
selected Interpreter Language (English, German, or Spanish).

Also provides:
  - Always-on "Hey Interpreter" voice wake-phrase detection (automatically strips
    "Hey Interpreter" from the transcript and triggers suggestions).
  - Configurable Auto Hesitation Detection (combines configurable silence duration
    with unfinished-clause, filler-word, and Whisper word-confidence cues).
"""

from __future__ import annotations

import asyncio
import io
import logging
import os
import re
import time
import wave
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, Awaitable, Optional

import httpx
import numpy as np
from faster_whisper import WhisperModel

logger = logging.getLogger("interpreter.transcription")

SAMPLE_RATE = 16000
MAX_BUFFER_SECONDS = 30
TRANSCRIBE_WINDOW_SECONDS = 30  # Transcribe the full 30-second rolling buffer for full context
MIN_AUDIO_SECONDS = 0.6         # Minimum audio before attempting transcription
SILENCE_RMS_THRESHOLD = 0.008   # RMS energy threshold to skip transcribing pure silence

WHISPER_LANG_CODES: dict[str, str] = {
    "english": "en",
    "german": "de",
    "spanish": "es",
}

# Matches "interpreter" and phonetic/Spanish/German Whisper spellings ("interpretor", "interpretador",
# "interpretar", "interpret", "intérprete", "interpreta", "dolmetscher") when spoken at the end of the buffer
WAKE_PHRASE_RE = re.compile(
    r"[\s,.;:?!\-—¿¡]*(?:\b(?:hey|hi|he|ey|okay|ok|hola|oye|hallo)[\s,]+)?\b(?:interp[a-zäöüßáéíóú]{2,8}|dolmetsch[a-zäöüß]{0,4})\b[.?!,;:\s]*$",
    re.IGNORECASE,
)

# Trailing connectors, prepositions, articles, and filler words indicating an unfinished sentence
HESITATION_TAIL_WORDS: set[str] = {
    # English connectors / articles / prepositions / auxiliaries
    "the", "a", "an", "to", "for", "with", "of", "in", "on", "at", "from", "by", "about",
    "because", "that", "which", "who", "where", "when", "how", "what", "if", "whether",
    "and", "but", "or", "so", "like", "as", "than", "into", "onto", "my", "your", "his",
    "her", "our", "their", "this", "these", "those", "some", "any", "is", "are", "was",
    "were", "have", "has", "had", "can", "could", "would", "should", "will", "want", "need",
    # German connectors / articles / prepositions
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer",
    "zu", "mit", "für", "von", "auf", "in", "an", "bei", "nach", "über", "unter", "vor",
    "weil", "dass", "ob", "wenn", "wo", "wie", "was", "und", "oder", "aber", "denn",
    "mein", "meine", "dein", "ihr", "unser", "ist", "sind", "habe", "hat", "kann", "möchte",
    # Spanish connectors / articles / prepositions
    "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "a", "en",
    "con", "por", "para", "sin", "sobre", "porque", "que", "donde", "dónde", "como", "cómo",
    "cuando", "cuándo", "si", "y", "o", "pero", "mi", "tu", "su", "es", "son", "está",
    "tengo", "quiero", "puedo", "necesito",
    # Multi-language hesitation fillers
    "uh", "um", "er", "ah", "hm", "hmm", "uhm", "äh", "ähm", "eh", "ehm", "este", "pues",
}


def has_hesitation_cue(text: str, word_confidence: float) -> bool:
    """
    Returns True if the current spoken transcript shows strong mid-sentence hesitation cues:
      1. Ends with an unfinished ellipsis (`...`) or comma/dash, OR
      2. Ends with a connector, article, preposition, auxiliary verb, or filler word, OR
      3. Faster-Whisper's segment word_confidence dropped below 0.78.
    """
    cleaned = text.strip()
    if not cleaned:
        return False
    if word_confidence < 0.78:
        return True
    if cleaned.endswith(("...", "…", ",", "-", "—")):
        return True

    words = re.findall(r"\w+", cleaned.lower(), flags=re.UNICODE)
    if not words:
        return False
    return words[-1] in HESITATION_TAIL_WORDS


@dataclass
class TranscriptState:
    """Tracks rolling transcription for the last 30 seconds."""
    full_text: str = ""
    last_snippet: str = ""
    word_confidence: float = 0.90
    language: str = "english"
    engine: str = "faster-whisper"
    updated_at: float = field(default_factory=time.time)

    @staticmethod
    def extract_snippet(text: str, max_words: int = 24) -> str:
        """Return up to the last 24 words so the user sees a larger context window."""
        words = text.strip().split()
        if not words:
            return ""
        if len(words) <= max_words:
            return " ".join(words)
        return "... " + " ".join(words[-max_words:])


class FasterWhisperEngine:
    """
    Singleton STT engine that automatically uses a local `whisper.cpp` Vulkan GPU server
    (`http://127.0.0.1:8080/inference`, e.g. large-v3-turbo on AMD RX 9070 XT) when running,
    and falls back seamlessly to local `faster-whisper` (`base`) if whisper-server is offline.
    """

    def __init__(self) -> None:
        self.whispercpp_url = os.getenv("WHISPERCPP_URL", "http://127.0.0.1:8080").rstrip("/")
        self.model_size = os.getenv("WHISPER_MODEL_SIZE", "base")
        self.device = os.getenv("WHISPER_DEVICE", "auto")
        self.compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
        self._model: Optional[WhisperModel] = None
        self._lock = asyncio.Lock()
        self._http = httpx.AsyncClient(timeout=10.0)
        self._whispercpp_available: Optional[bool] = None
        self._last_whispercpp_check: float = 0.0

    async def close(self) -> None:
        await self._http.aclose()

    async def check_whispercpp(self) -> bool:
        """Check whether local whisper.cpp server is running on port 8080."""
        now = time.time()
        if self._whispercpp_available is not None and (now - self._last_whispercpp_check) < 10.0:
            return self._whispercpp_available

        self._last_whispercpp_check = now
        try:
            resp = await self._http.get(f"{self.whispercpp_url}/", timeout=0.6)
            if resp.status_code < 500:
                if not self._whispercpp_available:
                    logger.info("Connected to local whisper.cpp Vulkan GPU server at %s", self.whispercpp_url)
                self._whispercpp_available = True
                return True
        except Exception:
            pass
        self._whispercpp_available = False
        return False

    @staticmethod
    def _float32_to_wav_bytes(audio_float32: np.ndarray) -> bytes:
        """Encode 16kHz float32 numpy audio into an in-memory 16-bit PCM WAV buffer."""
        pcm16 = np.clip(audio_float32 * 32767.0, -32768, 32767).astype(np.int16)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(SAMPLE_RATE)
            wf.writeframes(pcm16.tobytes())
        return buf.getvalue()

    async def ensure_loaded(self) -> Optional[WhisperModel]:
        # If whisper.cpp server is running, skip loading CPU faster-whisper
        if await self.check_whispercpp():
            return None
        if self._model is not None:
            return self._model
        async with self._lock:
            if self._model is not None:
                return self._model
            logger.info(
                "Loading Faster-Whisper model '%s' (device=%s, compute_type=%s)...",
                self.model_size,
                self.device,
                self.compute_type,
            )
            loop = asyncio.get_running_loop()
            self._model = await loop.run_in_executor(
                None,
                lambda: WhisperModel(
                    self.model_size,
                    device=self.device,
                    compute_type=self.compute_type,
                ),
            )
            logger.info("Faster-Whisper model '%s' loaded successfully.", self.model_size)
            return self._model

    async def transcribe_window(
        self, audio_float32: np.ndarray, language_key: str = "english"
    ) -> tuple[str, float]:
        """
        Transcribe a 16kHz float32 numpy array using whisper.cpp Vulkan server (if running)
        or Faster-Whisper (fallback). Returns (transcribed_text, avg_confidence).
        """
        whisper_lang = WHISPER_LANG_CODES.get(language_key.lower(), "en")

        # 1. Try local whisper.cpp GPU server first
        if await self.check_whispercpp():
            try:
                wav_bytes = self._float32_to_wav_bytes(audio_float32)
                files = {"file": ("audio.wav", wav_bytes, "audio/wav")}
                data = {
                    "language": whisper_lang,
                    "temperature": "0.0",
                    "response_format": "verbose_json",
                }
                resp = await self._http.post(
                    f"{self.whispercpp_url}/inference",
                    files=files,
                    data=data,
                )
                resp.raise_for_status()
                payload = resp.json()
                text = str(payload.get("text", "")).strip()
                # Clean Whisper bracketed non-speech tags like [BLANK_AUDIO], (music), etc.
                text = re.sub(r"\[[^\]]*\]|\([^)]*\)", "", text).strip()
                segments = payload.get("segments", [])
                probs = []
                for seg in segments:
                    avg_logprob = seg.get("avg_logprob")
                    if avg_logprob is not None:
                        probs.append(float(np.clip(np.exp(avg_logprob), 0.1, 0.99)))
                confidence = float(np.mean(probs)) if probs else 0.90
                return text, round(confidence, 2)
            except Exception as exc:
                logger.warning("whisper.cpp request failed (%s); falling back to faster-whisper.", exc)
                self._whispercpp_available = False

        # 2. Fallback: local Faster-Whisper
        model = await self.ensure_loaded()
        if model is None:
            return "", 0.0
        loop = asyncio.get_running_loop()

        def _run_whisper() -> tuple[str, float]:
            segments, _ = model.transcribe(
                audio_float32,
                language=whisper_lang,
                beam_size=1,
                best_of=1,
                temperature=0.0,
                vad_filter=True,
                vad_parameters=dict(min_silence_duration_ms=250),
                condition_on_previous_text=True,
            )
            texts: list[str] = []
            probs: list[float] = []
            for seg in segments:
                cleaned = seg.text.strip()
                if cleaned:
                    texts.append(cleaned)
                    avg_logprob = getattr(seg, "avg_logprob", -0.25)
                    probs.append(float(np.clip(np.exp(avg_logprob), 0.1, 0.99)))
            joined = " ".join(texts).strip()
            confidence = float(np.mean(probs)) if probs else 0.85
            return joined, round(confidence, 2)

        return await loop.run_in_executor(None, _run_whisper)


class RollingAudioSession:
    """
    Manages the rolling 30-second audio buffer for a single connected client,
    triggers periodic Faster-Whisper transcriptions when new speech arrives,
    detects "Hey Interpreter" voice triggers, and monitors silence + hesitation cues
    when Auto Hesitation Detection is enabled.
    """

    def __init__(
        self,
        whisper_engine: FasterWhisperEngine,
        on_transcript_update: Callable[[TranscriptState], Awaitable[None]],
        on_auto_trigger: Optional[Callable[[str, TranscriptState], Awaitable[None]]] = None,
    ) -> None:
        self.whisper_engine = whisper_engine
        self.on_transcript_update = on_transcript_update
        self.on_auto_trigger = on_auto_trigger
        self.language: str = "english"

        # Auto hesitation detection settings
        self.auto_mode: bool = False
        self.hesitation_seconds: float = 2.0

        self.max_samples = SAMPLE_RATE * MAX_BUFFER_SECONDS
        self._buffer = np.zeros(0, dtype=np.float32)
        self._has_new_speech = False
        self._last_speech_time: float = 0.0
        self._hesitation_fired_for_text: str = ""
        self._last_auto_trigger_time: float = 0.0
        self._running = False
        self._task: Optional[asyncio.Task] = None
        self.state = TranscriptState(
            language=self.language,
            engine=f"faster-whisper ({whisper_engine.model_size})",
        )
        self._history: deque[tuple[float, str]] = deque()

    def set_language(self, language_key: str) -> bool:
        """
        Update the active Interpreter Language for transcription.
        Clears the previous language's audio buffer if the language changed.
        """
        norm = language_key.strip().lower()
        if norm not in WHISPER_LANG_CODES:
            norm = "english"
        if norm != self.language:
            self.language = norm
            self.state.language = norm
            self.clear()
            return True
        return False

    def set_auto_settings(
        self,
        auto_mode: Optional[bool] = None,
        hesitation_seconds: Optional[float] = None,
    ) -> None:
        """Update Auto Hesitation Detection toggle and pause duration threshold (1.0s..4.5s)."""
        if auto_mode is not None:
            self.auto_mode = bool(auto_mode)
            if self.auto_mode:
                # Reset timer so enabling Auto doesn't immediately fire on old silence
                self._hesitation_fired_for_text = self.state.full_text
        if hesitation_seconds is not None:
            self.hesitation_seconds = max(1.0, min(4.5, float(hesitation_seconds)))

    def start(self) -> None:
        if not self._running:
            self._running = True
            self._task = asyncio.create_task(self._transcription_loop())

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    def clear(self) -> None:
        self._buffer = np.zeros(0, dtype=np.float32)
        self._history.clear()
        self.state.full_text = ""
        self.state.last_snippet = ""
        self._hesitation_fired_for_text = ""
        self._last_speech_time = 0.0

    def append_pcm16_bytes(self, pcm_bytes: bytes) -> None:
        """
        Receive raw 16-bit signed integer PCM audio at 16kHz from the browser WebSocket,
        convert to float32 [-1.0, 1.0], and append to the rolling 30s buffer.
        """
        if not pcm_bytes:
            return
        int16_samples = np.frombuffer(pcm_bytes, dtype=np.int16)
        if int16_samples.size == 0:
            return
        float_samples = int16_samples.astype(np.float32) / 32768.0

        rms = float(np.sqrt(np.mean(np.square(float_samples))))
        if rms >= SILENCE_RMS_THRESHOLD:
            self._has_new_speech = True
            self._last_speech_time = time.time()

        self._buffer = np.concatenate((self._buffer, float_samples))
        if self._buffer.size > self.max_samples:
            self._buffer = self._buffer[-self.max_samples :]

    async def append_selected_suggestion(self, text: str) -> None:
        """
        When the user selects a completion, append it to the current context
        so the next Ollama suggestion continues from it.
        """
        cleaned = text.strip()
        if not cleaned:
            return
        now = time.time()
        self.state.full_text = cleaned
        self.state.last_snippet = TranscriptState.extract_snippet(cleaned)
        self.state.updated_at = now
        self._hesitation_fired_for_text = cleaned
        await self.on_transcript_update(self.state)

    async def _transcription_loop(self) -> None:
        """
        Every ~0.25 seconds:
        1. If new voice activity arrived (checked every ~0.75s), transcribe the rolling
           window using Faster-Whisper in `self.language`.
        2. Check for the always-on "Hey Interpreter" wake phrase (strip & trigger).
        3. If `auto_mode` is enabled, check whether the user has paused mid-thought
           longer than the effective hesitation threshold.
        """
        window_samples = SAMPLE_RATE * TRANSCRIBE_WINDOW_SECONDS
        min_samples = int(SAMPLE_RATE * MIN_AUDIO_SECONDS)
        last_whisper_run = 0.0

        while self._running:
            await asyncio.sleep(0.25)
            now = time.time()

            # 1. Run Faster-Whisper transcription approximately every 0.75s when speech occurred
            if (
                self._has_new_speech
                and (now - last_whisper_run) >= 0.70
                and self._buffer.size >= min_samples
            ):
                self._has_new_speech = False
                last_whisper_run = now
                audio_slice = self._buffer[-window_samples:].copy()
                active_lang = self.language

                try:
                    text, confidence = await self.whisper_engine.transcribe_window(
                        audio_slice, language_key=active_lang
                    )
                    if text and active_lang == self.language:
                        # Check for "Interpreter" voice wake-phrase at the end of the utterance
                        wake_match = WAKE_PHRASE_RE.search(text)
                        if wake_match and (time.time() - self._last_auto_trigger_time) >= 2.2:
                            cleaned_text = WAKE_PHRASE_RE.sub("", text).strip()
                            # Trim the last ~3.5 seconds of audio buffer so the wake word
                            # is completely removed from the rolling audio window
                            trim_samples = int(SAMPLE_RATE * 3.5)
                            if self._buffer.size > trim_samples:
                                self._buffer = self._buffer[:-trim_samples]
                            else:
                                self._buffer = np.zeros(0, dtype=np.float32)

                            self._has_new_speech = False
                            if cleaned_text:
                                self.state.full_text = cleaned_text
                                self.state.last_snippet = TranscriptState.extract_snippet(cleaned_text)
                            self.state.word_confidence = confidence
                            self.state.language = active_lang
                            self.state.engine = f"faster-whisper ({self.whisper_engine.model_size}, {active_lang})"
                            self.state.updated_at = time.time()
                            self._hesitation_fired_for_text = self.state.full_text
                            self._last_auto_trigger_time = time.time()

                            # Update UI snippet immediately; only trigger im_stuck (no duplicate background generation)
                            if self.on_auto_trigger is not None:
                                await self.on_auto_trigger("voice_command", self.state)
                            continue

                        if text != self.state.full_text:
                            self.state.full_text = text
                            self.state.last_snippet = TranscriptState.extract_snippet(text)
                            self.state.word_confidence = confidence
                            self.state.language = active_lang
                            self.state.engine = f"faster-whisper ({self.whisper_engine.model_size}, {active_lang})"
                            self.state.updated_at = time.time()
                            await self.on_transcript_update(self.state)
                except Exception as exc:
                    logger.error("Error in Faster-Whisper transcription loop: %s", exc)

            # 2. Auto Hesitation Detection check
            if (
                self.auto_mode
                and self.on_auto_trigger is not None
                and self.state.full_text
                and self.state.full_text != self._hesitation_fired_for_text
                and self._last_speech_time > 0.0
                and not self._has_new_speech
            ):
                silence_elapsed = time.time() - self._last_speech_time
                cooldown_elapsed = time.time() - self._last_auto_trigger_time

                # Fast-track by 0.35s if strong mid-sentence hesitation cues are present
                cue_present = has_hesitation_cue(
                    self.state.full_text, self.state.word_confidence
                )
                effective_threshold = (
                    max(0.85, self.hesitation_seconds - 0.35)
                    if cue_present
                    else self.hesitation_seconds
                )

                if silence_elapsed >= effective_threshold and cooldown_elapsed >= 1.5:
                    self._hesitation_fired_for_text = self.state.full_text
                    self._last_auto_trigger_time = time.time()
                    await self.on_auto_trigger("hesitation", self.state)
