"""Gesprochenes mit faster-whisper lokal transkribieren."""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass

import numpy as np

log = logging.getLogger(__name__)

_model = None
_lock = threading.Lock()


@dataclass
class Transcript:
    text: str
    language: str | None
    language_probability: float | None
    speech_seconds: float


def _get_model(size: str, compute_type: str):
    global _model
    with _lock:
        if _model is None:
            from faster_whisper import WhisperModel

            log.info("Lade Whisper-Modell '%s' (%s) ...", size, compute_type)
            _model = WhisperModel(size, device="cpu", compute_type=compute_type)
        return _model


def transcribe(audio: np.ndarray | None, size: str = "small", compute_type: str = "int8") -> Transcript | None:
    """None, wenn kein Ton oder keine Sprache erkannt wurde (z. B. nur Musik)."""
    if audio is None or audio.size < 16000:
        return None
    model = _get_model(size, compute_type)
    segments, info = model.transcribe(
        audio,
        beam_size=5,
        vad_filter=True,  # filtert reine Musik weitgehend heraus
        condition_on_previous_text=False,  # weniger Wiederholungs-Halluzinationen
    )
    parts: list[str] = []
    speech = 0.0
    for seg in segments:
        if seg.no_speech_prob > 0.8:
            continue
        text = seg.text.strip()
        if text:
            parts.append(text)
            speech += seg.end - seg.start
    if not parts:
        return None
    return Transcript(
        text=" ".join(parts),
        language=info.language,
        language_probability=round(info.language_probability, 2) if info.language_probability else None,
        speech_seconds=round(speech, 1),
    )
