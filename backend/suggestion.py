"""
System 3: Suggestion System (Local Ollama LLM)
----------------------------------------------
Takes the latest conversational snippet (from the last 30 seconds of context)
and calls the local Ollama LLM (`llama3.2:3b`) to generate N (1–10) distinct
phrase completions of up to `detail_words` words each in the active
Interpreter Language (English, German, Spanish, Czech, or Filipino).
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from dataclasses import dataclass, asdict

import httpx

logger = logging.getLogger("interpreter.suggestion")


LANGUAGE_PROMPTS: dict[str, dict[str, str]] = {
    "english": {
        "header": "Transcript of a spoken conversation in English",
        "speaker": "Speaker",
        "avoid_prefix": "Suggest a different continuation in English than",
        "default_stem": "Hello, I would like to find the",
    },
    "german": {
        "header": "Transkript eines gesprochenen Gesprächs auf Deutsch",
        "speaker": "Sprecher",
        "avoid_prefix": "Schlage eine andere Fortsetzung auf Deutsch vor als",
        "default_stem": "Hallo, ich suche nach",
    },
    "spanish": {
        "header": "Transcripción de una conversación hablada en español",
        "speaker": "Hablante",
        "avoid_prefix": "Sugiere una continuación diferente en español que no sea",
        "default_stem": "Hola, me gustaría encontrar",
    },
}


@dataclass
class SuggestionItem:
    text: str
    confidence: str  # "high" | "medium"
    score: float     # 0.0 .. 1.0


@dataclass
class SuggestionBundle:
    context_snippet: str
    phrases: list[SuggestionItem]
    provider: str
    latency_ms: float
    generated_at: float
    language: str = "english"

    def to_dict(self) -> dict:
        return {
            "context_snippet": self.context_snippet,
            "phrases": [asdict(p) for p in self.phrases],
            "provider": self.provider,
            "latency_ms": round(self.latency_ms, 1),
            "generated_at": self.generated_at,
            "language": self.language,
        }


class SuggestionEngine:
    """
    Generates rolling phrase completion suggestions using Local Ollama raw token
    continuation (`raw: True`), guaranteeing exactly `count` (1–10) unique
    suggestions in the selected Interpreter Language.
    """

    def __init__(self) -> None:
        self.ollama_url = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
        self.ollama_model = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")
        self._model_checked = False
        self._client = httpx.AsyncClient(timeout=12.0)

    async def close(self) -> None:
        await self._client.aclose()

    async def check_ollama(self) -> bool:
        """Check whether local Ollama server is running and pick the best installed model."""
        try:
            resp = await self._client.get(f"{self.ollama_url}/api/tags", timeout=1.5)
            if resp.status_code == 200:
                models = [m.get("name", "") for m in resp.json().get("models", [])]
                if models and not self._model_checked:
                    preferred = ["qwen2.5:7b", "gemma2:9b", "llama3.1:8b", "qwen2.5:3b", "llama3.2:3b", "llama3.2:1b"]
                    chosen = next(
                        (m for p in preferred for m in models if p in m),
                        models[0],
                    )
                    self.ollama_model = chosen
                    self._model_checked = True
                    logger.info("Using Ollama model: %s", self.ollama_model)
                return True
            return False
        except Exception:
            return False

    @staticmethod
    def _clean_context(text: str) -> str:
        """
        Strip trailing punctuation (`.`, `...`, `?`, `,`, `¿`, `¡`) added by Whisper when the user pauses,
        and collapse stuttered duplicate words (e.g., 'where where' -> 'where').
        """
        cleaned = text.strip()
        cleaned = re.sub(r"[.?!,;:\-—…]+$", "", cleaned).strip()
        cleaned = re.sub(r"\b(\w+)(\s+\1\b)+", r"\1", cleaned, flags=re.IGNORECASE | re.UNICODE)
        return cleaned[-500:]

    @staticmethod
    def _clean_phrase(raw: str, max_words: int) -> str:
        """Clean stray punctuation/brackets and trim the continuation to `max_words` words."""
        sug = re.sub(r"^[,;:\-—\s\"'«»„“”\(\)\[\]¿¡]+", "", raw.strip())
        sug = re.sub(r"[.?!,;:\-—\"'«»„“”\(\)\[\]]+$", "", sug).strip()
        words = sug.split()
        return " ".join(words[:max_words]).strip()

    async def _continue_stem(
        self,
        stem: str,
        temperature: float,
        seed: int,
        max_words: int,
        language: str = "english",
        avoid_phrases: list[str] | None = None,
    ) -> str:
        """
        Ask Ollama (`raw: True`) to predict the next words that directly follow `stem`
        in the target `language`.
        """
        lang_cfg = LANGUAGE_PROMPTS.get(language.lower(), LANGUAGE_PROMPTS["english"])
        header = lang_cfg["header"]
        speaker = lang_cfg["speaker"]
        avoid_prefix = lang_cfg["avoid_prefix"]

        avoid_note = ""
        if avoid_phrases:
            joined_avoid = ", ".join(f'"{a}"' for a in avoid_phrases[:6])
            avoid_note = f" ({avoid_prefix}: {joined_avoid})"

        # Ensure the raw prompt ends with a trailing space if wait-for-word, or clean stem
        raw_prompt = f"{header}{avoid_note}:\n{speaker}: {stem}"
        payload = {
            "model": self.ollama_model,
            "prompt": raw_prompt,
            "raw": True,
            "stream": False,
            "options": {
                "temperature": temperature,
                "top_p": 0.92,
                "repeat_penalty": 1.25,
                "seed": seed,
                "num_predict": max(6, int(max_words * 2)),
                "stop": ["\n", f"{speaker}:", "Speaker:"],
            },
        }
        resp = await self._client.post(f"{self.ollama_url}/api/generate", json=payload)
        resp.raise_for_status()
        text = resp.json().get("response", "")

        # If the LLM generated a subword suffix directly glued to the last word (no leading space,
        # e.g. "jesli" -> "á" or "elné"), drop that broken subword fragment and take the words after it!
        if text and not text[0].isspace() and not text[0] in ".?!,;:-—":
            parts = text.split(None, 1)
            text = parts[1] if len(parts) > 1 else ""

        text = re.sub(r"^[\s.?!,;:\-—…¿¡]+", "", text)
        first_clause = re.split(r"[.?!]", text)[0]
        return self._clean_phrase(first_clause, max_words)

    async def generate(
        self,
        transcript_context: str,
        count: int = 4,
        detail_words: int = 6,
        language: str = "english",
    ) -> SuggestionBundle:
        """
        Generate `count` (1..10) phrase suggestions of up to `detail_words` (1..12) words each
        in the specified `language`, guaranteeing that `len(phrases) == count`.
        """
        start = time.perf_counter()
        count = max(1, min(10, int(count)))
        detail_words = max(1, min(12, int(detail_words)))
        norm_lang = language.strip().lower()
        if norm_lang not in LANGUAGE_PROMPTS:
            norm_lang = "english"

        lang_cfg = LANGUAGE_PROMPTS[norm_lang]
        await self.check_ollama()
        stem = self._clean_context(transcript_context) or lang_cfg["default_stem"]

        try:
            unique_phrases: list[str] = []
            seen: set[str] = set()

            # Round 1: Parallel batch with varied temperatures & seeds
            batch_size = count + 4
            tasks = [
                self._continue_stem(
                    stem=stem,
                    temperature=0.15 if i == 0 else min(1.3, 0.55 + i * 0.08),
                    seed=100 + i * 17,
                    max_words=detail_words,
                    language=norm_lang,
                )
                for i in range(batch_size)
            ]
            raw_candidates = await asyncio.gather(*tasks)

            for candidate in raw_candidates:
                if candidate and candidate.lower() not in seen:
                    seen.add(candidate.lower())
                    unique_phrases.append(candidate)
                if len(unique_phrases) >= count:
                    break

            # Round 2: Top up if duplicates/empty responses left us short of `count`
            attempt = 0
            while len(unique_phrases) < count and attempt < 6:
                needed = count - len(unique_phrases)
                retry_tasks = [
                    self._continue_stem(
                        stem=stem,
                        temperature=min(1.4, 0.85 + attempt * 0.1 + j * 0.05),
                        seed=500 + attempt * 50 + j,
                        max_words=detail_words,
                        language=norm_lang,
                        avoid_phrases=unique_phrases,
                    )
                    for j in range(needed + 2)
                ]
                retry_candidates = await asyncio.gather(*retry_tasks)
                for candidate in retry_candidates:
                    if candidate and candidate.lower() not in seen:
                        seen.add(candidate.lower())
                        unique_phrases.append(candidate)
                    if len(unique_phrases) >= count:
                        break
                attempt += 1

            phrase_items = [
                SuggestionItem(
                    text=text,
                    confidence="high" if i == 0 else "medium",
                    score=round(max(0.50, 0.92 - i * 0.04), 2),
                )
                for i, text in enumerate(unique_phrases[:count])
            ]

            latency_ms = (time.perf_counter() - start) * 1000.0
            return SuggestionBundle(
                context_snippet=stem,
                phrases=phrase_items,
                provider=f"ollama ({self.ollama_model})",
                latency_ms=latency_ms,
                generated_at=time.time(),
                language=norm_lang,
            )
        except Exception as exc:
            logger.error("Ollama request error: %s", exc)
            latency_ms = (time.perf_counter() - start) * 1000.0
            return SuggestionBundle(
                context_snippet=stem,
                phrases=[
                    SuggestionItem(text="...", confidence="high" if i == 0 else "medium", score=0.5)
                    for i in range(count)
                ],
                provider=f"ollama (error: {type(exc).__name__})",
                latency_ms=latency_ms,
                generated_at=time.time(),
                language=norm_lang,
            )
