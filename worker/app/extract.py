"""Aus Beschreibung, Transkript und Standbildern mit Claude ein strukturiertes deutsches Rezept machen."""

from __future__ import annotations

import base64
import logging
from typing import Literal, Optional

import anthropic
from pydantic import BaseModel, Field

from .media import Frame
from .transcribe import Transcript

log = logging.getLogger(__name__)


class Ingredient(BaseModel):
    amount: Optional[str] = Field(description="Menge als Text, z. B. '500', '1/2', '2-3'. null, wenn unbekannt.")
    unit: Optional[str] = Field(description="Einheit metrisch/deutsch: g, kg, ml, l, EL, TL, Prise, Stück, Päckchen. null wenn keine.")
    name: str = Field(description="Zutat auf Deutsch, z. B. 'Weizenmehl (Type 405)'.")
    note: Optional[str] = Field(description="Zusatz, z. B. 'zimmerwarm', 'im Video: 2 TL', 'vermutlich'. null wenn keiner.")


class IngredientGroup(BaseModel):
    title: Optional[str] = Field(description="Gruppenname wie 'Teig', 'Füllung', 'Soße'. null bei nur einer Gruppe.")
    items: list[Ingredient]


class RecipeExtraction(BaseModel):
    is_recipe: bool = Field(description="false, wenn das Video gar kein Rezept enthält.")
    title: str = Field(description="Kurzer deutscher Rezepttitel ohne Emojis und Hashtags.")
    summary: Optional[str] = Field(description="Ein bis zwei Sätze, was das Gericht ausmacht.")
    category: Literal["kochen", "backen"]
    servings: Optional[str] = Field(description="z. B. '4 Portionen', '1 Blech (20×20 cm)', '6–8 Stück'.")
    prep_minutes: Optional[int] = Field(description="Arbeitszeit in Minuten, nur wenn ableitbar.")
    total_minutes: Optional[int] = Field(description="Gesamtzeit inkl. Backen/Ruhen/Kühlen in Minuten, nur wenn ableitbar.")
    ingredient_groups: list[IngredientGroup]
    steps: list[str] = Field(description="Zubereitungsschritte, je ein ganzer deutscher Satz oder kurzer Absatz.")
    tags: list[str] = Field(description="3 bis 6 kurze deutsche Schlagwörter, klein geschrieben, z. B. 'vegetarisch', 'ofengericht'.")
    original_language: str = Field(description="ISO-639-1-Code der Originalsprache, z. B. 'de', 'en'.")
    needs_review: bool = Field(description="true, wenn Mengen oder Schritte fehlen oder geraten wurden.")
    review_notes: list[str] = Field(description="Kurze deutsche Hinweise für den Nutzer, z. B. Abweichungen zwischen Beschreibung und Video.")


SYSTEM_PROMPT = """\
Du wandelst Koch- und Back-Reels von Instagram und Facebook in saubere deutsche Rezepte für eine private Rezeptsammlung um.

Quellen und wie viel du ihnen trauen kannst:
1. Die Beschreibung (Caption) des Reels ist die verlässlichste Quelle. Mengen und Zutaten von dort haben Vorrang.
2. Das Transkript des Gesprochenen stammt von einer automatischen Spracherkennung. Es enthält Hörfehler, und bei reiner Musik erfindet die Erkennung manchmal einzelne Sätze. Nutze es als Ergänzung, vor allem für Schritte, Reihenfolge, Temperaturen und Zeiten, die in der Caption fehlen.
3. Die Standbilder zeigen, was im Video passiert, und Texteinblendungen. Nutze sie, um Schritte und Zutaten zu bestätigen oder zu ergänzen.

Regeln:
- Schreibe alles auf Deutsch. Übersetze fremdsprachige Rezepte sinngemäß und nutze deutsche Zutatennamen, die man im deutschen Supermarkt findet.
- Rechne in metrische Einheiten um (g, ml, °C). Cups, oz, sticks und °F umrechnen; Löffelmaße als EL/TL.
- Erfinde nichts stillschweigend. Wenn du etwas ergänzen musst, schreibe es in die note ("vermutlich") und setze needs_review auf true.
- Wenn Caption und Gesprochenes/Bilder sich widersprechen (z. B. 1 TL Salz vs. 2 TL), übernimm die Caption und schreibe einen kurzen Hinweis in review_notes, z. B. "Salz: Beschreibung 1 TL, im Video 2 TL".
- Fehlen Mengen oder wichtige Schritte, setze needs_review auf true und erkläre es in review_notes.
- Kategorie: "backen" für alles aus Teig, Kuchen, Torten, Brot, Brötchen, Gebäck, Kekse und süße Desserts (auch ohne Backen, z. B. No-Bake-Cheesecake). "kochen" für alles andere: Hauptgerichte, Beilagen, Suppen, Salate, Snacks, Saucen, herzhafte Ofengerichte und Frittiertes.
- Ignoriere Werbung, Hashtags, Aufrufe zum Folgen/Liken und Rabattcodes.
- Wenn das Video kein Rezept enthält, setze is_recipe auf false und fülle die übrigen Felder so knapp wie möglich.
"""


class NotARecipe(Exception):
    pass


class ExtractionRefused(Exception):
    pass


def build_user_content(
    *,
    url: str,
    author: str | None,
    title: str | None,
    caption: str,
    transcript: Transcript | None,
    frames: list[Frame],
    category_hint: str | None,
) -> list[dict]:
    content: list[dict] = []
    for frame in frames:
        content.append({"type": "text", "text": f"Standbild bei {frame.seconds:.0f} s:"})
        content.append({
            "type": "image",
            "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.standard_b64encode(frame.jpeg).decode()},
        })

    if transcript:
        transcript_block = (
            f"<transkript sprache=\"{transcript.language}\" sicherheit=\"{transcript.language_probability}\" "
            f"sprechdauer_s=\"{transcript.speech_seconds}\">\n{transcript.text}\n</transkript>"
        )
    else:
        transcript_block = "<transkript>Keine Sprache erkannt (vermutlich nur Musik).</transkript>"

    hint = (
        f"\nDer Nutzer hat die Kategorie \"{category_hint}\" vorgegeben. Verwende sie."
        if category_hint else ""
    )
    content.append({
        "type": "text",
        "text": (
            f"<quelle>\nLink: {url}\nKanal: {author or 'unbekannt'}\nTitel: {title or '-'}\n</quelle>\n"
            f"<caption>\n{caption or '(keine Beschreibung)'}\n</caption>\n"
            f"{transcript_block}\n\n"
            f"Erstelle daraus das Rezept.{hint}"
        ),
    })
    return content


def extract_recipe(
    client: anthropic.Anthropic,
    *,
    model: str,
    effort: str,
    user_content: list[dict],
) -> tuple[RecipeExtraction, str]:
    """Gibt das Rezept und das tatsächlich genutzte Modell zurück."""
    response = client.beta.messages.parse(
        model=model,
        max_tokens=16000,
        thinking={"type": "adaptive"},
        output_config={"effort": effort},
        # Falls die Sicherheitsprüfung des Modells fälschlich anschlägt, übernimmt automatisch ein Ersatzmodell
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_content}],
        output_format=RecipeExtraction,
    )
    if response.stop_reason == "refusal":
        raise ExtractionRefused("Die KI hat das Rezept abgelehnt.")
    if response.stop_reason == "max_tokens" or response.parsed_output is None:
        raise RuntimeError(f"KI-Antwort unvollständig (stop_reason={response.stop_reason}).")
    log.info(
        "Claude: %s in / %s out Tokens, Modell %s",
        response.usage.input_tokens, response.usage.output_tokens, response.model,
    )
    return response.parsed_output, response.model
