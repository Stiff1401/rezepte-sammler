"""Gesamter Ablauf: Link → Reel laden → Ton + Bilder → KI → fertiges Rezept (noch ohne Datenbank)."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from . import media, transcribe, units
from .config import Settings
from .extract import NotARecipe, RecipeExtraction, build_prompt

log = logging.getLogger(__name__)

Progress = Callable[[str], None]


@dataclass
class PipelineResult:
    media: media.ReelMedia
    transcript: transcribe.Transcript | None
    recipe: RecipeExtraction | None
    model: str | None
    cover: bytes | None
    cover_mime: str


def run(
    url: str,
    workdir: Path,
    settings: Settings,
    *,
    extractor,  # OllamaExtractor | ClaudeExtractor | None (None = ohne KI)
    category_hint: str | None = None,
    progress: Progress = lambda _msg: None,
) -> PipelineResult:
    progress("Reel wird geladen")
    reel = media.fetch(url, workdir, settings.max_video_seconds)

    transcript = None
    if reel.video_path:
        progress("Ton wird transkribiert")
        audio = media.decode_audio(reel.video_path)
        transcript = transcribe.transcribe(audio, settings.whisper_model, settings.whisper_compute_type)
        progress("Standbilder werden erstellt")
        reel.frames = media.extract_frames(reel.video_path, reel.duration, settings.frame_count, settings.frame_width)

    cover, cover_mime = reel.thumbnail, reel.thumbnail_mime
    if not cover and reel.frames:
        cover, cover_mime = reel.frames[0].jpeg, "image/jpeg"

    recipe = model = None
    if extractor is not None:
        if not reel.caption and not transcript and not reel.frames:
            raise NotARecipe("Im Reel wurden weder Beschreibung noch Sprache noch Bilder gefunden.")
        progress("Rezept wird erstellt")
        prompt = build_prompt(
            url=url,
            author=reel.author,
            title=reel.title,
            caption=reel.caption,
            transcript=transcript,
            frames=reel.frames,
            category_hint=category_hint,
        )
        recipe, model = extractor.extract(prompt, reel.frames)
        if not recipe.is_recipe:
            raise NotARecipe("In diesem Reel wurde kein Rezept gefunden.")
        units.normalize_recipe(recipe)  # cups/oz/°F usw. sicher in deutsche Einheiten
        if category_hint:
            recipe.category = category_hint  # Vorgabe des Nutzers gewinnt immer

    return PipelineResult(reel, transcript, recipe, model, cover, cover_mime)
