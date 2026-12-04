"""Testaufruf ohne Datenbank: python -m app.cli <reel-link> [--ohne-ki] [--bilder ordner/]

Zeigt Caption, Transkript und (mit KI) das fertige Rezept als JSON.
"""

from __future__ import annotations

import argparse
import json
import logging
import tempfile
from pathlib import Path

from . import pipeline, urls
from .config import Settings
from .extract import make_extractor


def main() -> None:
    parser = argparse.ArgumentParser(description="Reel testweise in ein Rezept umwandeln")
    parser.add_argument("url")
    parser.add_argument("--ohne-ki", action="store_true", help="nur laden und transkribieren")
    parser.add_argument("--kategorie", choices=["kochen", "backen"])
    parser.add_argument("--bilder", type=Path, help="Standbilder und Vorschaubild hierhin speichern")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    settings = Settings.from_env(require_supabase=False)
    extractor = None if args.ohne_ki else make_extractor(settings)
    if extractor:
        extractor.check()
    url = urls.extract_first_url(args.url) or args.url

    with tempfile.TemporaryDirectory() as tmp:
        result = pipeline.run(url, Path(tmp), settings, extractor=extractor, category_hint=args.kategorie)

    if args.bilder:
        args.bilder.mkdir(parents=True, exist_ok=True)
        if result.cover:
            (args.bilder / "cover.jpg").write_bytes(result.cover)
        for i, f in enumerate(result.media.frames):
            (args.bilder / f"frame-{i}-{f.seconds:.0f}s.jpg").write_bytes(f.jpeg)

    out = {
        "schluessel": urls.quick_key(url) or urls.key_from_info(url, result.media.info),
        "plattform": urls.platform_of(url),
        "kanal": result.media.author,
        "dauer_s": result.media.duration,
        "caption": result.media.caption,
        "transkript": result.transcript.__dict__ if result.transcript else None,
        "standbilder": len(result.media.frames),
        "vorschaubild_bytes": len(result.cover or b""),
        "modell": result.model,
        "rezept": result.recipe.model_dump() if result.recipe else None,
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
