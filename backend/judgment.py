"""
System 2: Judgment & Rolling Cache Manager + HCI Evaluation Logger
------------------------------------------------------------------
In Prototype v1:
- Continuously receives rolling transcript updates from System 1.
- Pre-generates and stores a rolling 30-second cache of phrase completion
  suggestions via System 3 in the selected Interpreter Language so that when
  the user presses "I'm Stuck", the suggestions are already cached (0ms latency).
- Supports dynamic suggestion count (default 4, range 1–10), detail level
  (default 6 words per suggestion, range 1–12), and Interpreter Language
  (english, german, spanish, czech, filipino).
- Automatically logs all events to anonymised CSV and JSONL files in `logs/`.
"""

from __future__ import annotations

import asyncio
import csv
import json
import logging
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Awaitable, Optional

from backend.suggestion import LANGUAGE_PROMPTS, SuggestionBundle, SuggestionEngine
from backend.transcription import TranscriptState

logger = logging.getLogger("interpreter.judgment")

LOGS_DIR = Path(__file__).resolve().parent.parent / "logs"
CSV_LOG_PATH = LOGS_DIR / "hci_events.csv"
JSONL_LOG_PATH = LOGS_DIR / "hci_events.jsonl"


class HCILogger:
    """Writes anonymised interaction logs to CSV and JSONL for coursework evaluation."""

    CSV_HEADERS = [
        "timestamp_iso",
        "session_id",
        "event_type",
        "num_suggestions",
        "detail_words",
        "context_snippet",
        "suggestions_shown",
        "provider",
        "cache_latency_ms",
    ]

    def __init__(self) -> None:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        if not CSV_LOG_PATH.exists():
            with open(CSV_LOG_PATH, mode="w", newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                writer.writerow(self.CSV_HEADERS)

    def log_event(
        self,
        session_id: str,
        event_type: str,
        num_suggestions: int = 4,
        detail_words: int = 6,
        context_snippet: str = "",
        suggestions_shown: Optional[list[str]] = None,
        provider: str = "",
        cache_latency_ms: float = 0.0,
    ) -> dict:
        now_iso = datetime.now(timezone.utc).isoformat()
        suggestions_list = suggestions_shown or []
        record = {
            "timestamp_iso": now_iso,
            "session_id": session_id,
            "event_type": event_type,
            "num_suggestions": num_suggestions,
            "detail_words": detail_words,
            "context_snippet": context_snippet,
            "suggestions_shown": " | ".join(suggestions_list),
            "provider": provider,
            "cache_latency_ms": round(cache_latency_ms, 1),
        }

        try:
            with open(CSV_LOG_PATH, mode="a", newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                writer.writerow([record[h] for h in self.CSV_HEADERS])

            with open(JSONL_LOG_PATH, mode="a", encoding="utf-8") as f:
                f.write(json.dumps(record) + "\n")
        except Exception as exc:
            logger.error("Failed to write HCI evaluation log: %s", exc)

        return record


class JudgmentCacheManager:
    """
    Manages the rolling 30-second suggestion cache and handles 'I'm Stuck'
    triggers for a single participant session.
    """

    def __init__(
        self,
        suggestion_engine: SuggestionEngine,
        hci_logger: HCILogger,
        on_cache_ready: Optional[Callable[[SuggestionBundle, int], Awaitable[None]]] = None,
    ) -> None:
        self.session_id = f"anon-{uuid.uuid4().hex[:8]}"
        self.suggestion_engine = suggestion_engine
        self.hci_logger = hci_logger
        self.on_cache_ready = on_cache_ready
        self.suggestion_count: int = 4
        self.detail_words: int = 6
        self.language: str = "english"
        self.tts_enabled: bool = False
        self.auto_mode: bool = False
        self.hesitation_seconds: float = 2.0

        self._rolling_cache: deque[SuggestionBundle] = deque(maxlen=30)
        self._latest_bundle: Optional[SuggestionBundle] = None
        self._worker_task: Optional[asyncio.Task[None]] = None
        self._pending_context: Optional[str] = None
        self._last_context_generated: str = ""
        self._last_count_generated: int = 0
        self._last_detail_generated: int = 0
        self._last_language_generated: str = ""

    def _default_stem(self) -> str:
        return LANGUAGE_PROMPTS.get(self.language, LANGUAGE_PROMPTS["english"])["default_stem"]

    async def update_settings(
        self,
        count: Optional[int] = None,
        detail_words: Optional[int] = None,
        language: Optional[str] = None,
        tts_enabled: Optional[bool] = None,
        auto_mode: Optional[bool] = None,
        hesitation_seconds: Optional[float] = None,
        current_context: str = "",
    ) -> None:
        """Update suggestion count, detail words, interpreter language, TTS toggle, and Auto Hesitation settings."""
        if tts_enabled is not None:
            self.tts_enabled = bool(tts_enabled)
        if auto_mode is not None:
            self.auto_mode = bool(auto_mode)
        if hesitation_seconds is not None:
            self.hesitation_seconds = max(1.0, min(4.5, float(hesitation_seconds)))

        changed = False
        lang_changed = False
        if count is not None:
            new_count = max(1, min(10, int(count)))
            if new_count != self.suggestion_count:
                self.suggestion_count = new_count
                changed = True
        if detail_words is not None:
            new_detail = max(1, min(12, int(detail_words)))
            if new_detail != self.detail_words:
                self.detail_words = new_detail
                changed = True
        if language is not None:
            norm_lang = language.strip().lower()
            if norm_lang in LANGUAGE_PROMPTS and norm_lang != self.language:
                self.language = norm_lang
                self._rolling_cache.clear()
                self._latest_bundle = None
                changed = True
                lang_changed = True

        if changed and (
            lang_changed
            or self.suggestion_count > self._last_count_generated
            or self.detail_words != self._last_detail_generated
        ):
            ctx = (
                self._default_stem()
                if lang_changed
                else (current_context.strip() or self._last_context_generated or self._default_stem())
            )
            self._pending_context = ctx
            self._last_context_generated = ""
            if self._worker_task is None or self._worker_task.done():
                self._worker_task = asyncio.create_task(self._process_pending_loop())

    async def initialize_default_cache(self) -> SuggestionBundle:
        """Seed an initial suggestion bundle so the cache is warm before speech even starts."""
        stem = self._default_stem()
        bundle = await self.suggestion_engine.generate(
            stem,
            count=self.suggestion_count,
            detail_words=self.detail_words,
            language=self.language,
        )
        self._latest_bundle = bundle
        self._last_context_generated = stem
        self._last_count_generated = len(bundle.phrases)
        self._last_detail_generated = self.detail_words
        self._last_language_generated = self.language
        self._rolling_cache.append(bundle)
        return bundle

    async def on_transcript_updated(self, state: TranscriptState) -> None:
        """
        Called whenever System 1 produces a new transcript snippet.
        Queues the newest full transcript for background generation.
        """
        context = state.full_text.strip()
        if not context or (
            context == self._last_context_generated
            and self._last_count_generated >= self.suggestion_count
            and self._last_detail_generated == self.detail_words
            and self._last_language_generated == self.language
        ):
            return

        self._pending_context = context
        if self._worker_task is None or self._worker_task.done():
            self._worker_task = asyncio.create_task(self._process_pending_loop())

    async def _process_pending_loop(self) -> None:
        """Processes only the MOST RECENT pending transcript context."""
        while self._pending_context is not None:
            context = self._pending_context
            self._pending_context = None
            target_count = self.suggestion_count
            target_detail = self.detail_words
            target_lang = self.language
            if (
                context == self._last_context_generated
                and self._last_count_generated >= target_count
                and self._last_detail_generated == target_detail
                and self._last_language_generated == target_lang
            ):
                continue

            bundle = await self.suggestion_engine.generate(
                context,
                count=target_count,
                detail_words=target_detail,
                language=target_lang,
            )
            self._latest_bundle = bundle
            self._last_context_generated = context
            self._last_count_generated = len(bundle.phrases)
            self._last_detail_generated = target_detail
            self._last_language_generated = target_lang

            now = time.time()
            while self._rolling_cache and (now - self._rolling_cache[0].generated_at) > 30.0:
                self._rolling_cache.popleft()
            self._rolling_cache.append(bundle)

            if self.on_cache_ready is not None:
                await self.on_cache_ready(bundle, len(self._rolling_cache))

    async def trigger_im_stuck(
        self,
        count: Optional[int] = None,
        detail_words: Optional[int] = None,
        language: Optional[str] = None,
        fallback_context: str = "",
        trigger_source: str = "manual",
    ) -> dict:
        """Triggered when the user clicks 'I'm Stuck', says 'Hey Interpreter', or pauses in Auto mode."""
        t0 = time.perf_counter()
        if count is not None:
            self.suggestion_count = max(1, min(10, int(count)))
        if detail_words is not None:
            self.detail_words = max(1, min(12, int(detail_words)))
        if language is not None and language.strip().lower() in LANGUAGE_PROMPTS:
            self.language = language.strip().lower()

        if self._worker_task is not None and not self._worker_task.done():
            try:
                await asyncio.wait_for(asyncio.shield(self._worker_task), timeout=1.2)
            except asyncio.TimeoutError:
                pass

        if (
            self._latest_bundle is None
            or len(self._latest_bundle.phrases) < self.suggestion_count
            or self._last_detail_generated != self.detail_words
            or self._last_language_generated != self.language
        ):
            ctx = fallback_context.strip() or self._last_context_generated or self._default_stem()
            self._latest_bundle = await self.suggestion_engine.generate(
                ctx,
                count=self.suggestion_count,
                detail_words=self.detail_words,
                language=self.language,
            )
            self._last_context_generated = ctx
            self._last_count_generated = len(self._latest_bundle.phrases)
            self._last_detail_generated = self.detail_words
            self._last_language_generated = self.language
            self._rolling_cache.append(self._latest_bundle)

        retrieval_ms = (time.perf_counter() - t0) * 1000.0
        bundle = self._latest_bundle
        items = bundle.phrases[: self.suggestion_count]

        event_prefix = (
            "voice_command_triggered"
            if trigger_source == "voice_command"
            else "auto_hesitation_triggered"
            if trigger_source == "hesitation"
            else "im_stuck_triggered"
        )

        self.hci_logger.log_event(
            session_id=self.session_id,
            event_type=f"{event_prefix}_{self.language}",
            num_suggestions=self.suggestion_count,
            detail_words=self.detail_words,
            context_snippet=TranscriptState.extract_snippet(bundle.context_snippet),
            suggestions_shown=[item.text for item in items],
            provider=bundle.provider,
            cache_latency_ms=retrieval_ms,
        )

        return {
            "trigger_source": trigger_source,
            "context_snippet": TranscriptState.extract_snippet(bundle.context_snippet),
            "suggestions": [
                {"text": item.text, "confidence": item.confidence, "score": item.score}
                for item in items
            ],
            "all_cached": bundle.to_dict(),
            "cache_retrieval_ms": round(retrieval_ms, 2),
            "rolling_cache_size": len(self._rolling_cache),
        }
